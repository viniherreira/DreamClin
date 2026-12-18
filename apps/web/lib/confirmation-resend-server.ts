import 'server-only';

import { Prisma, prisma } from '@clinicaiq/db';
import { WHATSAPP_TEMPLATES } from '@clinicaiq/whatsapp';
import { approvedAgendaTemplate } from './agenda-templates-sync';
import { dueResend, readResendRules, RESEND_GAP_MS, RESEND_GRACE_MS, wallToInstant, type ResendRule } from './confirmation-resend';
import { confirmationResendEnabled } from './feature-flags';
import { runWithinBudget } from './reminder-rules';
import { readonlyTenants } from './tenant-standing';
import { dispatchAppointmentMessage } from './whatsapp';

/**
 * O reenvio da confirmação, chamado a cada minuto pelo relógio do Supabase
 * (`crm/tick.ts`). Só sai pelo WhatsApp oficial, com o texto do lembrete já
 * aprovado pela Meta. Regras de hora em `confirmation-resend.ts`.
 */

const HORA = 60 * 60 * 1000;
/** Das 20h às 8h ninguém recebe: o que vence à noite pode esperar até 12 horas. */
const NOITE_MS = 12 * HORA;
const PEDEM_RESPOSTA = [WHATSAPP_TEMPLATES.appointmentConfirmation, WHATSAPP_TEMPLATES.appointmentCreated] as string[];
const POR_RODADA = 200;

export interface ResendRound {
  sent: number;
  failed: number;
}

/** Clínicas com reenvio ligado, texto aprovado, API oficial ativa e conta que pode gravar. */
async function resendTenants(tenantId?: string): Promise<{ tenantId: string; rules: ResendRule[] }[]> {
  const sessoes = await prisma.whatsAppSession.findMany({
    where: { ...(tenantId ? { tenantId } : {}), notifyReminder: true, NOT: { resendRules: { equals: Prisma.DbNull } }, tenant: { whatsappCloudAccount: { active: true } } },
    select: { tenantId: true, resendRules: true },
  });
  const ligadas: { tenantId: string; rules: ResendRule[] }[] = [];
  for (const s of sessoes) {
    const rules = readResendRules(s.resendRules);
    if (rules.length && (await confirmationResendEnabled(s.tenantId)) && (await approvedAgendaTemplate(s.tenantId, 'APPOINTMENT_REMINDER'))) ligadas.push({ tenantId: s.tenantId, rules });
  }
  if (!ligadas.length) return [];
  const semPlano = await readonlyTenants(ligadas.map((t) => t.tenantId));
  return ligadas.filter((t) => !semPlano.has(t.tenantId));
}

export interface ResendCandidate {
  tenantId: string;
  appointmentId: string;
  startTime: Date;
  /** Posição na lista de regras, a partir de zero. */
  rule: number;
}

export async function resendCandidates(tenantId: string, rules: readonly ResendRule[], now: Date): Promise<ResendCandidate[]> {
  const pediu = { direction: 'OUTBOUND' as const, templateName: { in: PEDEM_RESPOSTA }, resendStep: null, status: { in: ['SENT', 'DELIVERED', 'READ'] as ('SENT' | 'DELIVERED' | 'READ')[] } };
  // A hora de parede de agora, para comparar com o começo da consulta.
  const parede = (d: Date) => new Date(d.getTime() - (wallToInstant(d).getTime() - d.getTime()));
  const ags = await prisma.appointment.findMany({
    where: {
      tenantId,
      status: { in: ['SCHEDULED', 'RESCHEDULED'] },
      startTime: { gt: parede(now) },
      patient: { deletedAt: null, active: true, whatsappOptOut: false },
      messages: { some: pediu },
      OR: rules.map((r) =>
        r.when === 'AFTER'
          ? { messages: { some: { ...pediu, createdAt: { gte: new Date(now.getTime() - r.hours * HORA - NOITE_MS - RESEND_GRACE_MS), lte: new Date(now.getTime() - r.hours * HORA) } } } }
          : { startTime: { lte: parede(new Date(now.getTime() + r.hours * HORA)) } },
      ),
    },
    select: {
      id: true,
      patientId: true,
      startTime: true,
      messages: { where: { tenantId, createdAt: { lte: now } }, orderBy: { createdAt: 'desc' }, select: { direction: true, templateName: true, resendStep: true, status: true, createdAt: true } },
      resends: { where: { tenantId }, select: { startTime: true, step: true } },
    },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    take: POR_RODADA,
  });
  if (!ags.length) return [];
  const [remarcadas, escreveram] = await Promise.all([
    prisma.appointmentReschedule.groupBy({ by: ['appointmentId'], where: { tenantId, appointmentId: { in: ags.map((a) => a.id) } }, _max: { createdAt: true } }),
    // Texto solto do paciente não aponta para uma consulta: vale para todas as dele.
    prisma.whatsAppMessage.groupBy({ by: ['patientId'], where: { tenantId, patientId: { in: ags.map((a) => a.patientId) }, appointmentId: null, direction: 'INBOUND', createdAt: { lte: now } }, _max: { createdAt: true } }),
  ]);
  const escreveuEm = new Map(escreveram.map((r) => [r.patientId, r._max.createdAt]));
  const remarcadaEm = new Map(remarcadas.map((r) => [r.appointmentId, r._max.createdAt]));

  return ags.flatMap((a) => {
    const desde = remarcadaEm.get(a.id) ?? new Date(0);
    // Depois de remarcar, só vale o que foi dito sobre o horário novo.
    const conversa = a.messages.filter((m) => m.createdAt > desde);
    // Respondeu qualquer coisa: daqui em diante é com a recepção.
    if (conversa.some((m) => m.direction === 'INBOUND')) return [];
    const pedidos = conversa.filter((m) => m.direction === 'OUTBOUND' && m.resendStep === null && PEDEM_RESPOSTA.includes(m.templateName ?? '') && ['SENT', 'DELIVERED', 'READ'].includes(m.status));
    if (!pedidos.length) return [];
    const pedido = pedidos[0];
    const escreveu = escreveuEm.get(a.patientId);
    if (escreveu && escreveu > pedidos[pedidos.length - 1].createdAt) return [];
    const done = a.resends.filter((r) => r.startTime.getTime() === a.startTime.getTime()).map((r) => r.step - 1);
    const rule = dueResend(rules, { startTime: a.startTime, askedAt: pedido.createdAt, lastSentAt: conversa[0].createdAt, done }, now);
    return rule === null ? [] : [{ tenantId, appointmentId: a.id, startTime: a.startTime, rule }];
  });
}

/**
 * Reserva e manda. A reserva é única por consulta, horário e posição: dois
 * relógios rodando juntos não mandam a mesma mensagem duas vezes. Se o envio
 * falhar, não tenta de novo: o motivo aparece em Confirmações.
 */
async function sendOne(c: ResendCandidate, now: Date): Promise<boolean | null> {
  const step = c.rule + 1;
  const reservou = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reenvio:${c.tenantId}:${c.appointmentId}`}))`;
    // Confirmou, cancelou ou mudou de horário enquanto a fila andava?
    const ainda = await tx.appointment.findFirst({
      where: {
        id: c.appointmentId,
        tenantId: c.tenantId,
        startTime: c.startTime,
        status: { in: ['SCHEDULED', 'RESCHEDULED'] },
        // Outra rodada acabou de reservar um reenvio diferente.
        resends: { none: { createdAt: { gt: new Date(now.getTime() - RESEND_GAP_MS) } } },
      },
      select: { id: true },
    });
    if (!ainda) return false;
    return (await tx.confirmationResend.createMany({ data: [{ tenantId: c.tenantId, appointmentId: c.appointmentId, startTime: c.startTime, step, createdAt: now }], skipDuplicates: true })).count === 1;
  });
  if (!reservou) return null;
  const r = await dispatchAppointmentMessage(c.appointmentId, 'reminder', { resendStep: step });
  if (r.success) await prisma.confirmationResend.updateMany({ where: { tenantId: c.tenantId, appointmentId: c.appointmentId, startTime: c.startTime, step }, data: { sent: true } });
  return r.success;
}

export async function sendConfirmationResends(now: Date = new Date(), opts: { budgetMs?: number; tenantId?: string } = {}): Promise<ResendRound> {
  const deadline = Date.now() + (opts.budgetMs ?? 8_000);
  const conta: ResendRound = { sent: 0, failed: 0 };
  for (const t of await resendTenants(opts.tenantId)) {
    if (Date.now() >= deadline) break;
    // Quem ficar para trás entra no minuto seguinte, dentro das duas horas de folga.
    await runWithinBudget(await resendCandidates(t.tenantId, t.rules, now), 4, deadline, async (c) => {
      const ok = await sendOne(c, now).catch(() => false);
      if (ok === true) conta.sent++;
      else if (ok === false) conta.failed++;
    });
  }
  return conta;
}

/** Reenvios que saíram desde um instante, para a tela Canais do CRM. */
export const resendsSince = (tenantId: string, since: Date) =>
  prisma.whatsAppMessage.count({ where: { tenantId, direction: 'OUTBOUND', resendStep: { not: null }, status: { in: ['SENT', 'DELIVERED', 'READ'] }, createdAt: { gte: since } } });
