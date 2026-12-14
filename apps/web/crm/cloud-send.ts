import { decrypt, encrypt, getTenantClient, prisma } from '@clinicaiq/db';
import { CloudApiError } from '@clinicaiq/whatsapp';
import { activeCloudAccount, cloudClient, windowOpen, type CloudAccount } from './cloud';
import { leadHashesForChat } from './phone';
import { previewText } from './chat-ingest';
import { fileNameOf, isStoredRef, readChatMedia } from './media-store';
import { READONLY_SEND_MESSAGE, tenantReadonly } from '@/lib/tenant-standing';

const CLOUD_KIND = { IMAGE: 'image', VIDEO: 'video', AUDIO: 'audio', DOCUMENT: 'document' } as const;

/**
 * Envio das mensagens do CRM pela API oficial: a linha é reservada antes de
 * mandar, a falha passageira volta para a fila e a definitiva vira "não
 * enviada" com o motivo. O id da mensagem é a Meta que dá.
 */

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [30_000, 2 * 60_000, 5 * 60_000, 15 * 60_000];
const GIVE_UP_AFTER_MS = 60 * 60_000;
/** Reserva de quem está mandando: cobre subir a mídia e mandar (até ~2 min). */
export const CLAIM_MS = 180_000;
/** A Meta recusou porque a pessoa parou de receber marketing. */
const META_OPT_OUT = 131050;

function masterKey(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error('ENCRYPTION_MASTER_KEY not set');
  return key;
}

const SENDABLE = ['CRM', 'BROADCAST', 'BOT'] as const;

export type CloudSendResult = { ok: true } | { ok: false; error: string };

export async function sendViaCloud(
  account: CloudAccount,
  chatMessageId: string,
  now: Date = new Date(),
): Promise<CloudSendResult> {
  const { tenantId } = account;
  const db = getTenantClient(tenantId);
  const claim = await db.chatMessage.updateMany({
    where: {
      id: chatMessageId,
      direction: 'OUTBOUND',
      origin: { in: [...SENDABLE] },
      status: 'PENDING',
      acceptedAt: null,
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }],
    },
    data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
  });
  if (claim.count === 0) return { ok: false, error: 'not-pending' };

  const row = await db.chatMessage.findFirst({
    where: { id: chatMessageId },
    select: {
      id: true,
      origin: true,
      textEncrypted: true,
      templateName: true,
      templateLang: true,
      templateParams: true,
      buttons: true,
      kind: true,
      mediaRef: true,
      mimeType: true,
      attempts: true,
      at: true,
      nextAttemptAt: true,
      conversation: { select: { id: true, phoneEncrypted: true, lastInboundAt: true, lastMessageAt: true, leadId: true, patientId: true } },
      broadcastRecipient: { select: { id: true, broadcastId: true, lead: { select: { id: true, whatsappOptOut: true, patient: { select: { whatsappOptOut: true } } } } } },
    },
  });
  if (!row) return { ok: false, error: 'not-found' };

  const fail = async (errorMessage: string) => {
    await db.chatMessage.updateMany({
      where: { id: row.id },
      data: { status: 'FAILED', claimedUntil: null, nextAttemptAt: null, errorMessage },
    });
    return { ok: false as const, error: errorMessage };
  };

  if (now.getTime() - dueSince(row.at, row.nextAttemptAt).getTime() > GIVE_UP_AFTER_MS) return fail('Não foi enviada a tempo. Tente de novo.');

  // Transmissão para quem pediu para sair depois de entrar na fila: não sai.
  const rec = row.origin === 'BROADCAST' ? row.broadcastRecipient : null;
  if (rec && (rec.lead.whatsappOptOut || rec.lead.patient?.whatsappOptOut)) {
    await db.broadcastRecipient.updateMany({ where: { id: rec.id }, data: { status: 'SKIPPED', skipReason: 'Pediu para não receber', chatMessageId: null } });
    await db.chatMessage.deleteMany({ where: { id: row.id, status: 'PENDING', acceptedAt: null } });
    await db.broadcast.updateMany({ where: { id: rec.broadcastId }, data: { skipped: { increment: 1 } } });
    return { ok: false, error: 'opted-out' };
  }
  // Clínica em só leitura (teste acabou sem plano, fatura vencida): o robô, a
  // transmissão e as automações param aqui, num lugar só. Vira "não enviada"
  // em vez de ficar na fila e sair semanas depois, quando ela pagar.
  if (await tenantReadonly(tenantId, now)) return fail(READONLY_SEND_MESSAGE);

  let text = '';
  let phone = '';
  try {
    text = row.textEncrypted ? decrypt(row.textEncrypted, masterKey(), tenantId) : '';
    phone = decrypt(row.conversation.phoneEncrypted, masterKey(), tenantId);
  } catch {
    return fail('Mensagem ilegível.');
  }

  if (!row.templateName && !windowOpen(row.conversation.lastInboundAt, now)) {
    return fail('Passaram 24 horas desde a última mensagem da pessoa. Use um modelo aprovado.');
  }

  const api = cloudClient(account);
  const buttons = Array.isArray(row.buttons) ? (row.buttons as { id: string; title: string }[]) : [];
  const cloudKind = isStoredRef(row.mediaRef) ? CLOUD_KIND[row.kind as keyof typeof CLOUD_KIND] : undefined;
  try {
    let mediaId: string | null = null;
    if (cloudKind && row.mediaRef) {
      const file = await readChatMedia(row.mediaRef);
      if (!file) return fail('O arquivo não foi encontrado. Envie de novo.');
      mediaId = await api.uploadMedia(file.bytes, row.mimeType ?? file.contentType, fileNameOf(row.mediaRef));
    }
    const sent = cloudKind && mediaId
      ? await api.sendMedia(phone, cloudKind, mediaId, text || undefined, fileNameOf(row.mediaRef!))
      : row.templateName
      ? await api.sendTemplate(phone, row.templateName, row.templateLang ?? 'pt_BR', (row.templateParams as string[] | null) ?? [])
      : buttons.length > 0 && buttons.length <= 3
        ? await api.sendButtons(phone, text, buttons)
        : buttons.length > 3
          ? await api.sendList(phone, text, 'Ver opções', buttons)
          : await api.sendText(phone, text);

    await db.chatMessage.updateMany({
      where: { id: row.id },
      data: { externalId: sent.id, acceptedAt: new Date(), attempts: row.attempts + 1, claimedUntil: null, nextAttemptAt: null, errorMessage: null },
    });
    // Transmissão e robô: a conversa mostra a mensagem quando ela sai, não quando entrou na fila.
    if (row.conversation.lastMessageAt.getTime() <= now.getTime()) {
      await db.conversation.updateMany({
        where: { id: row.conversation.id, lastMessageAt: { lte: now } },
        data: { lastMessageAt: now, lastPreviewEncrypted: encrypt(previewText(row.kind, text || null), masterKey(), tenantId) },
      });
    }
    return { ok: true };
  } catch (e) {
    const err =
      e instanceof CloudApiError ? e : new CloudApiError(0, undefined, 'Falha ao falar com a Meta.', true, false, String(e));
    if (err.code === META_OPT_OUT) {
      await markOptOut(tenantId, { leadId: rec?.lead.id ?? row.conversation.leadId, patientId: row.conversation.patientId });
    }
    if (err.code === 190) {
      await prisma.whatsAppCloudAccount.update({ where: { id: account.id }, data: { status: 'ERROR', lastError: err.userMessage } });
    }
    const attempts = row.attempts + 1;
    if (!err.retryable || attempts >= MAX_ATTEMPTS) return fail(err.userMessage);
    await db.chatMessage.updateMany({
      where: { id: row.id },
      data: {
        attempts,
        claimedUntil: null,
        nextAttemptAt: new Date(now.getTime() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]),
      },
    });
    return { ok: false, error: err.userMessage };
  }
}

/** Desde quando a linha está para sair: a hora marcada ou a da nova tentativa. */
export function dueSince(at: Date, nextAttemptAt: Date | null): Date {
  return nextAttemptAt && nextAttemptAt.getTime() > at.getTime() ? nextAttemptAt : at;
}

/**
 * A pessoa parou de receber marketing (erro 131050 da Meta): o lead e o
 * paciente da conversa ficam marcados, e as próximas transmissões pulam.
 */
export async function markOptOut(tenantId: string, who: { leadId?: string | null; patientId?: string | null }): Promise<void> {
  const db = getTenantClient(tenantId);
  if (who.leadId) await db.lead.updateMany({ where: { id: who.leadId }, data: { whatsappOptOut: true } });
  if (who.patientId) await db.patient.updateMany({ where: { id: who.patientId }, data: { whatsappOptOut: true } });
}

/** Mensagem nossa recusada com 131050 pelo webhook: marca quem é da conversa. */
export async function markOptOutByMessage(tenantId: string, externalId: string): Promise<void> {
  const db = getTenantClient(tenantId);
  const m = await db.chatMessage.findFirst({
    where: { externalId, direction: 'OUTBOUND' },
    select: { conversation: { select: { leadId: true, patientId: true } }, broadcastRecipient: { select: { leadId: true } } },
  });
  if (!m) return;
  await markOptOut(tenantId, { leadId: m.broadcastRecipient?.leadId ?? m.conversation.leadId, patientId: m.conversation.patientId });
}

/** A pessoa escreveu que não quer mais receber mensagens: os leads com esse número ficam marcados. */
export async function markLeadsOptOutByPhone(tenantId: string, phone: string): Promise<void> {
  await getTenantClient(tenantId).lead.updateMany({ where: { phoneHash: { in: leadHashesForChat(phone, tenantId) } }, data: { whatsappOptOut: true } });
}

export const META_OPT_OUT_CODE = META_OPT_OUT;

/**
 * Roda as tarefas com no máximo `total` ao mesmo tempo e `perKey` da mesma
 * chave (clínica), parando de pegar novas quando o prazo vence.
 */
export async function runLimited<T>(
  items: T[],
  keyOf: (t: T) => string,
  opts: { total: number; perKey: number; deadline: number },
  fn: (t: T) => Promise<void>,
): Promise<number> {
  const queue = [...items];
  const busy = new Map<string, number>();
  let started = 0;
  const next = (): T | undefined => {
    const i = queue.findIndex((t) => (busy.get(keyOf(t)) ?? 0) < opts.perKey);
    return i < 0 ? undefined : queue.splice(i, 1)[0];
  };
  let waiting: (() => void)[] = [];
  const worker = async () => {
    for (;;) {
      if (Date.now() >= opts.deadline) return;
      const t = next();
      if (t === undefined) {
        if (queue.length === 0) return;
        // Todas as que faltam são de clínica cheia: espera uma terminar.
        await new Promise<void>((r) => waiting.push(r));
        continue;
      }
      const k = keyOf(t);
      busy.set(k, (busy.get(k) ?? 0) + 1);
      started += 1;
      try {
        await fn(t);
      } catch (e) {
        // Uma tarefa ruim não para as outras.
        console.error('[fila] tarefa falhou', e instanceof Error ? e.message : e);
      } finally {
        busy.set(k, (busy.get(k) ?? 1) - 1);
        const acordar = waiting;
        waiting = [];
        for (const w of acordar) w();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.total) }, worker));
  return started;
}

/**
 * A fila da API oficial, rodada pelo relógio do CRM: em lotes até acabar o
 * tempo da rodada, várias clínicas ao mesmo tempo e poucas mensagens de cada
 * clínica por vez.
 */
export async function processCloudQueue(
  now: Date = new Date(),
  opts: { budgetMs?: number; batch?: number; total?: number; perTenant?: number } = {},
): Promise<number> {
  const deadline = Date.now() + (opts.budgetMs ?? 30_000);
  const accounts = new Map<string, CloudAccount | null>();
  const seen = new Set<string>();
  let sent = 0;

  while (Date.now() < deadline) {
    const due = await prisma.chatMessage.findMany({
      where: {
        direction: 'OUTBOUND',
        origin: { in: [...SENDABLE] },
        status: 'PENDING',
        acceptedAt: null,
        attempts: { lt: MAX_ATTEMPTS },
        at: { lte: new Date(now.getTime() - 10_000) },
        tenant: { whatsappCloudAccount: { is: { active: true, status: 'CONNECTED' } } },
        ...(seen.size ? { id: { notIn: [...seen] } } : {}),
        AND: [
          { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
          { OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
        ],
      },
      select: { id: true, tenantId: true },
      orderBy: { at: 'asc' },
      take: opts.batch ?? 200,
    });
    if (due.length === 0) break;
    for (const m of due) seen.add(m.id);

    for (const m of due) {
      if (!accounts.has(m.tenantId)) accounts.set(m.tenantId, await activeCloudAccount(m.tenantId));
    }
    await runLimited(due, (m) => m.tenantId, { total: opts.total ?? 8, perKey: opts.perTenant ?? 3, deadline }, async (m) => {
      const account = accounts.get(m.tenantId);
      if (!account) return;
      const r = await sendViaCloud(account, m.id, now).catch(() => ({ ok: false }) as const);
      if (r.ok) sent += 1;
    });
  }
  return sent;
}
