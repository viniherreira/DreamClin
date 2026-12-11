import { getTenantClient, prisma, type Prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { renderTemplateBody } from '@clinicaiq/whatsapp';
import { activeCloudAccount } from './cloud';
import { ensureConversationForLead, writeChatMessage } from './conversations';
import { audienceWhere, parseAudience, type Audience } from './audience';
import { decryptPhone, isValidPhone, maskPhone } from './phone';
import { readonlyTenants } from '@/lib/tenant-standing';

/**
 * Transmissões: uma mensagem para um grupo de leads, como no Kommo.
 *
 * Cada pessoa vira uma mensagem na fila da própria conversa, com hora marcada.
 * Pela API oficial só dá para mandar modelo aprovado. Sem a API oficial, o
 * texto livre só existe no desenvolvimento e nos testes (a mensagem é simulada).
 */

export { audienceWhere, EMPTY_AUDIENCE, parseAudience, type Audience } from './audience';

/** As horas de saída: meio segundo entre uma mensagem e outra. */
export function sendTimes(n: number, start: Date): Date[] {
  return Array.from({ length: n }, (_, i) => new Date(start.getTime() + i * 500));
}

/** Transmissão de texto livre só sem a API oficial, e só fora da produção. */
const NO_CHANNEL = 'Conecte o WhatsApp oficial da clínica para mandar transmissões.';
const semCanalEmProducao = () => process.env.NODE_ENV === 'production';

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';
export const personalize = (text: string, name: string) => text.replace(/\{nome\}/gi, firstName(name));

export interface AudiencePreview {
  total: number;
  optedOut: number;
  reachable: number;
}

/** Alguns nomes de quem recebe, para a tela mostrar (telefone mascarado). */
export async function sampleAudience(db: TenantPrismaClient, tenantId: string, a: Audience, take = 8) {
  const rows = await db.lead.findMany({
    where: { ...audienceWhere(a), whatsappOptOut: false },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, name: true, phoneEncrypted: true, stage: { select: { name: true } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, phone: maskPhone(decryptPhone(r.phoneEncrypted, tenantId)), stage: r.stage.name }));
}

export async function previewAudience(db: TenantPrismaClient, a: Audience): Promise<AudiencePreview> {
  const where = audienceWhere(a);
  const [total, optedOut] = await Promise.all([
    db.lead.count({ where }),
    db.lead.count({ where: { ...where, OR: [{ whatsappOptOut: true }, { patient: { whatsappOptOut: true } }] } }),
  ]);
  return { total, optedOut, reachable: total - optedOut };
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

export interface NewBroadcast {
  name: string;
  audience: Audience;
  text?: string | null;
  templateId?: string | null;
  /** Por variável: texto fixo ou "{nome}". */
  templateParams?: string[];
  scheduledAt?: Date | null;
}

export async function createBroadcast(
  db: TenantPrismaClient,
  actor: { tenantId: string; userId: string },
  input: NewBroadcast,
  now: Date = new Date(),
): Promise<Result<{ broadcastId: string; startNow: boolean }>> {
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, message: 'Dê um nome à transmissão.' };
  const cloud = await activeCloudAccount(actor.tenantId);

  let text: string | null = null;
  let templateId: string | null = null;
  let params: string[] = [];
  if (cloud) {
    const t = input.templateId
      ? await db.messageTemplate.findFirst({ where: { id: input.templateId, status: 'APPROVED' } })
      : null;
    if (!t) return { ok: false, message: 'Na API oficial, a transmissão precisa de um modelo aprovado.' };
    if (t.category === 'AUTHENTICATION') return { ok: false, message: 'Modelo de autenticação não serve para transmissão.' };
    params = (input.templateParams ?? []).slice(0, t.variables).map((p) => p.trim());
    if (params.length < t.variables || params.some((p) => !p)) return { ok: false, message: 'Preencha todas as variáveis do modelo.' };
    templateId = t.id;
  } else {
    if (semCanalEmProducao()) return { ok: false, message: NO_CHANNEL };
    text = (input.text ?? '').trim();
    if (!text) return { ok: false, message: 'Escreva a mensagem.' };
    if (text.length > 1000) return { ok: false, message: 'A mensagem passa de 1000 caracteres.' };
  }

  const scheduledAt = input.scheduledAt && input.scheduledAt.getTime() > now.getTime() + 60_000 ? input.scheduledAt : null;
  const preview = await previewAudience(db, input.audience);
  if (preview.reachable === 0) return { ok: false, message: 'Ninguém neste público pode receber a transmissão.' };

  const b = await db.broadcast.create({
    data: {
      tenantId: actor.tenantId,
      name,
      status: scheduledAt ? 'SCHEDULED' : 'SENDING',
      text,
      templateId,
      templateParams: params,
      audience: input.audience as unknown as Prisma.InputJsonValue,
      scheduledAt,
      createdById: actor.userId,
    },
    select: { id: true },
  });
  return { ok: true, broadcastId: b.id, startNow: !scheduledAt };
}

/** Quanto tempo uma rodada segura a transmissão (o relógio não pega junto). */
export const BROADCAST_LEASE_MS = 2 * 60_000;
/** Pessoas por lote. */
const BATCH = 200;

export interface StartOptions {
  /** Tempo máximo desta rodada; o resto fica para o relógio seguinte. */
  budgetMs?: number;
  batch?: number;
}

/**
 * Põe na fila uma mensagem por pessoa do público, em lotes, até acabar o tempo
 * da rodada. O andamento é a própria lista de quem já recebeu: quem já está na
 * lista é pulado, e o relógio continua de onde parou (`startDueBroadcasts`).
 *
 * Reserva por prazo (`updatedAt` no futuro): se a rodada cair no meio, outra
 * pega depois que o prazo vence. Acabou o público, a reserva fica até vencer,
 * para quem chamar de novo logo em seguida não fazer nada.
 */
export async function startBroadcast(
  tenantId: string,
  broadcastId: string,
  now: Date = new Date(),
  opts: StartOptions = {},
): Promise<Result<{ queued: number; skipped: number }>> {
  const db = getTenantClient(tenantId);
  const leaseUntil = new Date(now.getTime() + BROADCAST_LEASE_MS);
  const claim = await db.broadcast.updateMany({
    where: { id: broadcastId, OR: [{ status: 'SCHEDULED' }, { status: 'SENDING', updatedAt: { lte: now } }] },
    data: { status: 'SENDING', updatedAt: leaseUntil },
  });
  if (claim.count === 0) return { ok: false, message: 'Esta transmissão já começou ou foi cancelada.' };
  await db.broadcast.updateMany({ where: { id: broadcastId, startedAt: null }, data: { startedAt: now, updatedAt: leaseUntil } });

  const b = await db.broadcast.findFirst({ where: { id: broadcastId }, include: { template: true } });
  if (!b) return { ok: false, message: 'Transmissão não encontrada.' };
  const cloud = await activeCloudAccount(tenantId);
  const channel = cloud ? 'cloud' : 'none';

  const cancel = async (why: string) => {
    await db.broadcast.updateMany({ where: { id: b.id }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now } });
    return { ok: false as const, message: why };
  };
  if (channel === 'cloud' && !(b.template && b.template.status === 'APPROVED')) {
    return cancel('O canal agora é a API oficial e a transmissão não tem modelo aprovado.');
  }
  if (channel === 'none' && semCanalEmProducao()) return cancel(NO_CHANNEL);
  if (channel === 'none' && !b.text) {
    return cancel('A API oficial foi desligada e a transmissão só tem modelo dela.');
  }

  const audience = parseAudience(b.audience);
  // Só quem já era do público quando ela começou: a lista não cresce sem fim.
  const where: Prisma.LeadWhereInput = {
    AND: [audienceWhere(audience), { createdAt: { lte: b.startedAt ?? now } }, { broadcastRecipients: { none: { broadcastId: b.id } } }],
  };
  // A próxima mensagem sai meio segundo depois da última já na fila.
  const ultima = await db.chatMessage.findFirst({
    where: { broadcastRecipient: { broadcastId: b.id } },
    orderBy: { at: 'desc' },
    select: { at: true },
  });
  let nextAt = ultima && ultima.at.getTime() + 500 > now.getTime() ? new Date(ultima.at.getTime() + 500) : now;

  const deadline = Date.now() + (opts.budgetMs ?? 40_000);
  const batchSize = opts.batch ?? BATCH;
  let queued = 0;
  let skipped = 0;
  let acabou = false;

  while (Date.now() < deadline) {
    const leads = await db.lead.findMany({
      where,
      select: { id: true, name: true, phoneEncrypted: true, phoneHash: true, whatsappOptOut: true, patient: { select: { whatsappOptOut: true } } },
      orderBy: { createdAt: 'asc' },
      take: batchSize,
    });
    if (leads.length === 0) {
      acabou = true;
      break;
    }
    // Dois negócios da mesma pessoa: uma mensagem só.
    const jaNaLista = await db.lead.findMany({
      where: { phoneHash: { in: leads.map((l) => l.phoneHash) }, broadcastRecipients: { some: { broadcastId: b.id, status: 'QUEUED' } } },
      select: { phoneHash: true },
    });
    const telefones = new Set(jaNaLista.map((l) => l.phoneHash));

    let qLote = 0;
    let sLote = 0;
    for (const l of leads) {
      const reason =
        l.whatsappOptOut || l.patient?.whatsappOptOut
          ? 'Pediu para não receber'
          : !isValidPhone(decryptPhone(l.phoneEncrypted, tenantId))
            ? 'Telefone inválido'
            : telefones.has(l.phoneHash)
              ? 'Mesmo telefone de outro lead'
              : null;
      if (reason) {
        sLote += 1;
        await db.broadcastRecipient.create({ data: { tenantId, broadcastId: b.id, leadId: l.id, status: 'SKIPPED', skipReason: reason } });
        continue;
      }
      const conv = await ensureConversationForLead(db, tenantId, l.id);
      const params = ((b.templateParams as string[] | null) ?? []).map((p) => personalize(p, l.name));
      const text = channel === 'cloud' ? renderTemplateBody(b.template!.body, params) : personalize(b.text!, l.name);
      const msg = conv.ok
        ? await writeChatMessage(db, { tenantId, userId: null }, conv.conversationId, text, now, {
            origin: 'BROADCAST',
            sendAt: nextAt,
            ...(channel === 'cloud' ? { template: { name: b.template!.name, lang: b.template!.language, params } } : {}),
          })
        : conv;
      if (msg.ok && conv.ok) {
        qLote += 1;
        telefones.add(l.phoneHash);
        nextAt = new Date(nextAt.getTime() + 500);
        await db.broadcastRecipient.create({
          data: { tenantId, broadcastId: b.id, leadId: l.id, conversationId: conv.conversationId, chatMessageId: msg.messageId },
        });
      } else {
        sLote += 1;
        await db.broadcastRecipient.create({
          data: { tenantId, broadcastId: b.id, leadId: l.id, status: 'SKIPPED', skipReason: msg.ok ? 'Sem conversa' : msg.message },
        });
      }
    }
    queued += qLote;
    skipped += sLote;
    // Andamento gravado a cada lote; a reserva continua valendo.
    await db.broadcast.updateMany({
      where: { id: b.id },
      data: { total: { increment: qLote + sLote }, skipped: { increment: sLote }, updatedAt: new Date(Date.now() + BROADCAST_LEASE_MS) },
    });
    if (leads.length < batchSize) {
      acabou = true;
      break;
    }
  }

  // Falta gente: solta a reserva para o próximo relógio continuar já.
  if (!acabou) await db.broadcast.updateMany({ where: { id: b.id, status: 'SENDING' }, data: { updatedAt: now } });
  return { ok: true, queued, skipped };
}

/** Ainda há gente do público fora da lista? */
async function hasUnqueued(tenantId: string, b: { id: string; audience: Prisma.JsonValue; startedAt: Date | null }): Promise<boolean> {
  const db = getTenantClient(tenantId);
  const one = await db.lead.findFirst({
    where: {
      AND: [audienceWhere(parseAudience(b.audience)), { createdAt: { lte: b.startedAt ?? new Date() } }, { broadcastRecipients: { none: { broadcastId: b.id } } }],
    },
    select: { id: true },
  });
  return Boolean(one);
}

/** Cancela: a agendada não começa; da que está saindo, o que ainda não saiu fica. */
export async function cancelBroadcast(db: TenantPrismaClient, broadcastId: string, now: Date = new Date()): Promise<Result<{ removed: number }>> {
  const b = await db.broadcast.findFirst({ where: { id: broadcastId }, select: { id: true, status: true } });
  if (!b) return { ok: false, message: 'Transmissão não encontrada.' };
  if (b.status !== 'SCHEDULED' && b.status !== 'SENDING') return { ok: false, message: 'Esta transmissão já terminou.' };

  const pendentes = await db.broadcastRecipient.findMany({
    where: { broadcastId, chatMessage: { status: 'PENDING', acceptedAt: null } },
    select: { id: true, chatMessageId: true },
  });
  const ids = pendentes.map((p) => p.chatMessageId).filter((x): x is string => Boolean(x));
  await db.broadcastRecipient.updateMany({ where: { id: { in: pendentes.map((p) => p.id) } }, data: { status: 'CANCELLED', chatMessageId: null } });
  // Só as que ninguém pegou para mandar agora.
  const { count } = await db.chatMessage.deleteMany({
    where: { id: { in: ids }, status: 'PENDING', acceptedAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
  });
  await db.broadcast.updateMany({ where: { id: broadcastId }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now } });
  return { ok: true, removed: count };
}

// ─── Relógio ─────────────────────────────────────────────────────────────────

/**
 * As agendadas que chegaram na hora e as que estão saindo com a reserva livre
 * (lote seguinte, ou rodada que caiu no meio).
 */
export async function startDueBroadcasts(now: Date = new Date(), budgetMs = 15_000): Promise<number> {
  const due = await prisma.broadcast.findMany({
    where: {
      OR: [
        { status: 'SCHEDULED', scheduledAt: { lte: now } },
        { status: 'SENDING', updatedAt: { lte: now } },
      ],
    },
    select: { id: true, tenantId: true, status: true },
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
    take: 20,
  });
  // Clínica em só leitura: a transmissão fica agendada, sem gastar a lista em
  // mensagens que não sairiam. Pagou, ela começa no minuto seguinte.
  const semPlano = await readonlyTenants(due.map((b) => b.tenantId), now);
  const deadline = Date.now() + budgetMs;
  let n = 0;
  for (const b of due.filter((x) => !semPlano.has(x.tenantId)).slice(0, 5)) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const r = await startBroadcast(b.tenantId, b.id, now, { budgetMs: left });
    if (r.ok && b.status === 'SCHEDULED') n += 1;
  }
  return n;
}

/** As que já puseram todo o público na fila e não têm nada esperando terminam. */
export async function finishBroadcasts(now: Date = new Date()): Promise<number> {
  const sending = await prisma.broadcast.findMany({
    // Reserva vencida: ninguém está pondo gente na fila agora.
    where: { status: 'SENDING', startedAt: { not: null, lt: new Date(now.getTime() - 30_000) }, updatedAt: { lte: now } },
    select: { id: true, tenantId: true, audience: true, startedAt: true },
    take: 50,
  });
  let n = 0;
  for (const b of sending) {
    const pendentes = await prisma.broadcastRecipient.count({
      where: { broadcastId: b.id, chatMessage: { status: 'PENDING', acceptedAt: null } },
    });
    if (pendentes === 0 && !(await hasUnqueued(b.tenantId, b))) {
      await prisma.broadcast.updateMany({ where: { id: b.id, status: 'SENDING' }, data: { status: 'DONE', finishedAt: now } });
      n += 1;
    }
  }
  return n;
}

// ─── Números ─────────────────────────────────────────────────────────────────

export interface BroadcastStats {
  total: number;
  skipped: number;
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  replied: number;
}

export async function broadcastStats(db: TenantPrismaClient, broadcastId: string): Promise<BroadcastStats> {
  const rows = await db.broadcastRecipient.findMany({
    where: { broadcastId },
    select: {
      status: true,
      conversationId: true,
      chatMessage: { select: { status: true, acceptedAt: true, at: true } },
    },
  });
  const s: BroadcastStats = { total: rows.length, skipped: 0, waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, replied: 0 };
  const respondidas: { conversationId: string; at: Date }[] = [];
  for (const r of rows) {
    const m = r.chatMessage;
    if (r.status === 'SKIPPED' || r.status === 'CANCELLED' || !m) {
      s.skipped += 1;
      continue;
    }
    if (m.status === 'FAILED') s.failed += 1;
    else if (m.status === 'PENDING' && !m.acceptedAt) s.waiting += 1;
    else {
      s.sent += 1;
      if (m.status === 'DELIVERED' || m.status === 'READ') s.delivered += 1;
      if (m.status === 'READ') s.read += 1;
      if (r.conversationId) respondidas.push({ conversationId: r.conversationId, at: m.at });
    }
  }
  // Respondeu = o contato escreveu depois que a transmissão saiu.
  if (respondidas.length) {
    const ultimas = await db.chatMessage.groupBy({
      by: ['conversationId'],
      where: { conversationId: { in: respondidas.map((r) => r.conversationId) }, origin: 'CONTACT' },
      _max: { at: true },
    });
    const ultima = new Map(ultimas.map((u) => [u.conversationId, u._max.at]));
    s.replied = respondidas.filter((r) => (ultima.get(r.conversationId)?.getTime() ?? 0) > r.at.getTime()).length;
  }
  return s;
}
