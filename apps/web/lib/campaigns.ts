import 'server-only';

import { decrypt, getTenantClient, prisma } from '@clinicaiq/db';
import { firstName, META_OPT_OUT_CODE } from '@clinicaiq/whatsapp';
import { fillMetaBody } from './agenda-templates';
import { activeCloudAccount } from './cloud-account';
import { clinicParams } from './clinic-templates';
import { approvedCampaignByBody, approvedClinicTemplate } from './clinic-templates-sync';
import { clinicTemplatesEnabled } from './feature-flags';
import { normalizeBrazilPhone } from './phone';
import { readonlyTenants } from './tenant-standing';
import { sendApprovedTemplate } from './whatsapp';

/**
 * As campanhas da clínica pela API oficial: um texto aprovado pela Meta, para
 * pacientes que autorizaram receber promoções. A lista entra na fila e o
 * relógio do minuto (`crm/tick.ts`) manda aos poucos.
 */

/** Teto diário por clínica, para o volume de marketing ficar plausível. */
export const DAILY_LIMIT = 200;
/** Por campanha e por minuto. */
const POR_RODADA = 20;
/** Reserva mais velha que isto: a função caiu no meio do envio. */
const RESERVA_MS = 10 * 60_000;

/** Como as mensagens da campanha ficam no histórico do WhatsApp. */
export const campaignHistoryName = (campaignId: string) => `campanha_${campaignId}`;

/** Quem pode receber: ativo, autorizou promoções e não pediu para parar. */
export const CAMPAIGN_AUDIENCE = { active: true, deletedAt: null, whatsappOptOut: false, marketingConsentAt: { not: null } } as const;

/** Quantas mensagens de campanha a clínica ainda pode pôr na fila hoje (janela de 24 horas). */
export async function campaignRoom(tenantId: string, now: Date = new Date()): Promise<number> {
  const usadas = await getTenantClient(tenantId).campaignRecipient.count({
    where: { createdAt: { gte: new Date(now.getTime() - 86_400_000) }, status: { not: 'FAILED' } },
  });
  return Math.max(0, DAILY_LIMIT - usadas);
}

export async function createCampaign(
  tenantId: string,
  userId: string | null,
  input: { name: string; templateId: string; patientIds: string[] },
): Promise<{ ok: true; campaignId: string; queued: number } | { ok: false; message: string }> {
  if (!(await clinicTemplatesEnabled(tenantId))) return { ok: false, message: 'O envio de campanhas pelo WhatsApp oficial chega em breve.' };
  if (!(await activeCloudAccount(tenantId))) return { ok: false, message: 'Conecte a API oficial do WhatsApp primeiro (tela WhatsApp).' };
  const modelo = await approvedClinicTemplate(tenantId, 'CAMPAIGN', input.templateId);
  if (!modelo) return { ok: false, message: 'Este texto não está aprovado pela Meta. Escolha outro ou espere a aprovação.' };

  const db = getTenantClient(tenantId);
  // A lista veio da tela: confere de novo quem é da clínica e aceita receber.
  const pacientes = await db.patient.findMany({ where: { ...CAMPAIGN_AUDIENCE, id: { in: [...new Set(input.patientIds)] } }, select: { id: true } });
  if (!pacientes.length) return { ok: false, message: 'Nenhum dos pacientes escolhidos autorizou mensagens promocionais.' };
  const cabem = await campaignRoom(tenantId);
  if (pacientes.length > cabem) {
    return { ok: false, message: cabem === 0 ? `A clínica já usou as ${DAILY_LIMIT} mensagens de hoje. Tente amanhã.` : `Hoje ainda cabem ${cabem} mensagens. Diminua a lista.` };
  }

  // Dois cliques, ou duas abas: a mesma campanha não sai duas vezes.
  const repetida = await db.campaign.findFirst({
    where: { name: input.name, message: modelo.body, createdAt: { gte: new Date(Date.now() - 2 * 60_000) } },
    select: { id: true },
  });
  if (repetida) return { ok: false, message: 'Esta campanha acabou de ser enviada.' };

  const campanha = await prisma.$transaction(async (tx) => {
    const c = await tx.campaign.create({
      data: { tenantId, name: input.name, message: modelo.body, status: 'SENDING', total: pacientes.length, createdById: userId, startedAt: new Date() },
      select: { id: true },
    });
    await tx.campaignRecipient.createMany({ data: pacientes.map((p) => ({ tenantId, campaignId: c.id, patientId: p.id })) });
    await tx.auditLog.create({ data: { tenantId, userId, action: 'CAMPAIGN_SENT', entity: 'Campaign', entityId: c.id, metadata: { pacientes: pacientes.length } } });
    return c;
  });
  return { ok: true, campaignId: campanha.id, queued: pacientes.length };
}

/**
 * Uma rodada do relógio: cada campanha manda um pouco. Cada pessoa é reservada
 * antes de mandar, então duas rodadas juntas não repetem. Se a função cair no
 * meio, a pessoa fica como "não enviada": melhor faltar do que mandar duas vezes.
 */
export async function runCampaigns(now: Date = new Date(), opts: { budgetMs?: number; tenantId?: string } = {}): Promise<number> {
  const fim = Date.now() + (opts.budgetMs ?? 8_000);
  const abertas = await prisma.campaign.findMany({
    where: { status: 'SENDING', ...(opts.tenantId ? { tenantId: opts.tenantId } : {}) },
    orderBy: { createdAt: 'asc' },
    take: 20,
    select: { id: true, tenantId: true, message: true, tenant: { select: { name: true } } },
  });
  if (!abertas.length) return 0;
  const paradas = await readonlyTenants(abertas.map((c) => c.tenantId));
  let enviadas = 0;
  for (const c of abertas) {
    if (Date.now() >= fim) break;
    enviadas += await runOne(c, now, fim, paradas.has(c.tenantId));
  }
  return enviadas;
}

async function runOne(c: { id: string; tenantId: string; message: string; tenant: { name: string } }, now: Date, fim: number, semPlano: boolean): Promise<number> {
  const db = getTenantClient(c.tenantId);
  await db.campaignRecipient.updateMany({
    where: { campaignId: c.id, status: 'PENDING', sentAt: { lt: new Date(now.getTime() - RESERVA_MS) } },
    data: { status: 'FAILED', error: 'O envio parou no meio.' },
  });

  const modelo = await approvedCampaignByBody(c.tenantId, c.message);
  const motivo = semPlano ? 'A assinatura da clínica está parada.' : !modelo ? 'A Meta não aprova mais este texto.' : !(await activeCloudAccount(c.tenantId)) ? 'O WhatsApp da clínica foi desconectado.' : null;
  if (motivo) {
    await db.campaignRecipient.updateMany({ where: { campaignId: c.id, status: 'PENDING', sentAt: null }, data: { status: 'FAILED', error: motivo } });
  }

  let enviadas = 0;
  const fila = motivo
    ? []
    : await db.campaignRecipient.findMany({
        where: { campaignId: c.id, status: 'PENDING', sentAt: null },
        take: POR_RODADA,
        orderBy: { id: 'asc' },
        select: { id: true, patient: { select: { id: true, name: true, socialName: true, phoneEncrypted: true, active: true, deletedAt: true, whatsappOptOut: true, marketingConsentAt: true } } },
      });
  for (const r of fila) {
    if (Date.now() >= fim) break;
    const { count } = await db.campaignRecipient.updateMany({ where: { id: r.id, status: 'PENDING', sentAt: null }, data: { sentAt: new Date() } });
    if (!count) continue;
    const falhou = (error: string) => db.campaignRecipient.updateMany({ where: { id: r.id }, data: { status: 'FAILED', error, sentAt: null } });
    const p = r.patient;
    // Entre entrar na fila e sair, a pessoa pode ter pedido para parar.
    if (!p.active || p.deletedAt || p.whatsappOptOut || !p.marketingConsentAt) {
      await falhou('O paciente não aceita mais receber promoções.');
      continue;
    }
    const to = telefone(p.phoneEncrypted, c.tenantId);
    if (!to) {
      await falhou('Paciente sem WhatsApp válido no cadastro.');
      continue;
    }
    const params = clinicParams(modelo!.varKeys, { nome: firstName(p.socialName || p.name), clinica: c.tenant.name });
    const envio = await sendApprovedTemplate({
      tenantId: c.tenantId,
      patientId: p.id,
      to,
      templateName: modelo!.name,
      language: modelo!.language,
      params,
      content: fillMetaBody(modelo!.body, params),
      historyName: campaignHistoryName(c.id),
    });
    if (envio.ok) {
      enviadas += 1;
      await db.campaignRecipient.updateMany({ where: { id: r.id }, data: { status: 'SENT', error: null } });
    } else {
      await falhou(envio.error ?? 'O envio falhou.');
      if (envio.code === META_OPT_OUT_CODE) await db.patient.updateMany({ where: { id: p.id }, data: { whatsappOptOut: true } });
    }
  }

  // Uma consulta só: em três, uma mensagem de outra rodada saía entre "enviadas" e
  // "faltam", e a campanha terminava com uma a menos na conta.
  const contas = await db.campaignRecipient.groupBy({ by: ['status'], where: { campaignId: c.id }, _count: { _all: true } });
  const conta = (status: string) => contas.find((x) => x.status === status)?._count._all ?? 0;
  const [sent, failed, faltam] = [conta('SENT'), conta('FAILED'), conta('PENDING')];
  // Só em campanha aberta: uma rodada com a conta velha não muda a que já terminou.
  await db.campaign.updateMany({ where: { id: c.id, status: 'SENDING' }, data: { sent, failed, ...(faltam === 0 ? { status: 'DONE', finishedAt: now } : {}) } });
  return enviadas;
}

function telefone(cifrado: string, tenantId: string): string | null {
  try {
    return normalizeBrazilPhone(decrypt(cifrado, process.env.ENCRYPTION_MASTER_KEY ?? '', tenantId)) || null;
  } catch {
    return null;
  }
}

/** Quantas de cada campanha a Meta recusou depois de aceitar (o "enviada" não quer dizer "chegou"). */
export async function campaignDelivery(tenantId: string, ids: string[]): Promise<Map<string, { delivered: number; refused: number; reason: string | null }>> {
  const out = new Map<string, { delivered: number; refused: number; reason: string | null }>();
  if (!ids.length) return out;
  const db = getTenantClient(tenantId);
  const nomes = ids.map(campaignHistoryName);
  const [grupos, erros] = await Promise.all([
    db.whatsAppMessage.groupBy({ by: ['templateName', 'status'], where: { templateName: { in: nomes }, externalId: { not: null } }, _count: { _all: true } }),
    db.whatsAppMessage.findMany({
      where: { templateName: { in: nomes }, status: 'FAILED', externalId: { not: null }, errorMessage: { not: null } },
      distinct: ['templateName'],
      orderBy: { createdAt: 'desc' },
      select: { templateName: true, errorMessage: true },
    }),
  ]);
  for (const id of ids) {
    const nome = campaignHistoryName(id);
    const soma = (s: string[]) => grupos.filter((g) => g.templateName === nome && s.includes(g.status)).reduce((n, g) => n + g._count._all, 0);
    out.set(id, { delivered: soma(['DELIVERED', 'READ']), refused: soma(['FAILED']), reason: erros.find((e) => e.templateName === nome)?.errorMessage ?? null });
  }
  return out;
}
