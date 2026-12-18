import 'server-only';

import { prisma } from '@clinicaiq/db';
import { approvedClinicTemplate } from './clinic-templates-sync';
import { daytime, wallToInstant } from './confirmation-resend';
import { clinicTemplatesEnabled, googleReviewEnabled } from './feature-flags';
import { runWithinBudget } from './reminder-rules';
import { inviteStatus, monthsBefore, REVIEW_AFTER_HOURS, REVIEW_BLOCK_TEXT, REVIEW_EVERY_MONTHS, reviewBlock } from './review-invites';
import { readonlyTenants } from './tenant-standing';
import { dispatchReviewInvite } from './whatsapp';

/**
 * O convite para avaliar no Google: sozinho, algumas horas depois do
 * atendimento, ou pelo botão na janela do agendamento. Regras em
 * `review-invites.ts`. Ler e responder avaliações pela API do Google fica para
 * depois: quando vier, entra aqui ao lado, com a conta do Google por unidade.
 */

const HORA = 60 * 60 * 1000;
/** A recepção às vezes só marca "compareceu" no fim do dia. Mais que isto, o convite já não combina. */
const FOLGA_MS = 24 * HORA;

const limitado = (n: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, n));

export async function reviewSettings(tenantId: string): Promise<{ on: boolean; afterHours: number; everyMonths: number }> {
  const s = await prisma.whatsAppSession.findUnique({ where: { tenantId }, select: { notifyReview: true, reviewAfterHours: true, reviewEveryMonths: true } });
  return {
    on: s?.notifyReview ?? false,
    afterHours: limitado(s?.reviewAfterHours ?? REVIEW_AFTER_HOURS.padrao, REVIEW_AFTER_HOURS),
    everyMonths: limitado(s?.reviewEveryMonths ?? REVIEW_EVERY_MONTHS.padrao, REVIEW_EVERY_MONTHS),
  };
}

/** O link da unidade do atendimento. Agendamento sem unidade é da principal. */
async function reviewLinks(tenantId: string): Promise<(unitId: string | null) => string | null> {
  const units = await prisma.clinicUnit.findMany({ where: { tenantId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true, googleReviewUrl: true } });
  return (unitId) => (units.find((u) => u.id === unitId) ?? units[0])?.googleReviewUrl ?? null;
}

export type InviteResult = { ok: true } | { ok: false; message: string };

/**
 * Confere tudo, reserva e manda. A trava é por paciente: dois atendimentos no
 * mesmo dia, ou o botão junto com a rotina, rendem um convite só.
 */
export async function inviteToReview(tenantId: string, appointmentId: string, source: 'AUTO' | 'MANUAL', userId: string | null, now: Date = new Date()): Promise<InviteResult> {
  const { everyMonths } = await reviewSettings(tenantId);
  const linkDe = await reviewLinks(tenantId);
  const a = await prisma.appointment.findFirst({ where: { id: appointmentId, tenantId }, select: { patientId: true } });
  if (!a) return { ok: false, message: 'Agendamento não encontrado.' };

  const reserva = await prisma.$transaction(async (tx): Promise<{ ok: true; link: string } | { ok: false; message: string }> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`avaliacao:${tenantId}:${a.patientId}`}))`;
    const [ag, anteriores] = await Promise.all([
      tx.appointment.findFirst({ where: { id: appointmentId, tenantId }, select: { status: true, unitId: true, patient: { select: { active: true, deletedAt: true, whatsappOptOut: true } }, reviewInvite: { select: { id: true } } } }),
      tx.reviewInvite.findMany({ where: { tenantId, patientId: a.patientId, sent: true }, orderBy: { createdAt: 'desc' }, take: 5, select: { createdAt: true, messageId: true } }),
    ]);
    if (!ag) return { ok: false, message: 'Agendamento não encontrado.' };
    // Convite que a Meta recusou depois de aceitar não chegou a ninguém: não conta.
    const ids = anteriores.map((i) => i.messageId).filter((x): x is string => Boolean(x));
    const falhas = new Set(ids.length ? (await tx.whatsAppMessage.findMany({ where: { tenantId, id: { in: ids }, status: 'FAILED' }, select: { id: true } })).map((m) => m.id) : []);
    const ultimo = anteriores.find((i) => !i.messageId || !falhas.has(i.messageId));
    const link = linkDe(ag.unitId);
    const motivo = reviewBlock(
      { status: ag.status, hasLink: Boolean(link), optedOut: ag.patient.whatsappOptOut, patientActive: ag.patient.active && !ag.patient.deletedAt, lastInviteAt: ultimo?.createdAt ?? null },
      everyMonths,
      now,
    );
    if (motivo || !link) return { ok: false, message: REVIEW_BLOCK_TEXT[motivo ?? 'NO_LINK'] };
    // A rotina tenta uma vez só; a pessoa pode insistir no que falhou.
    if (ag.reviewInvite && source === 'AUTO') return { ok: false, message: REVIEW_BLOCK_TEXT.TOO_SOON };
    const dados = { source, sent: true, messageId: null, createdById: userId, createdAt: now };
    await tx.reviewInvite.upsert({ where: { appointmentId }, create: { ...dados, tenantId, patientId: a.patientId, appointmentId }, update: dados });
    return { ok: true, link };
  });
  if (!reserva.ok) return reserva;

  const r = await dispatchReviewInvite(tenantId, a.patientId, reserva.link).catch(() => ({ ok: false, messageId: null, error: 'send-failed' }));
  await prisma.reviewInvite.updateMany({ where: { tenantId, appointmentId }, data: { sent: r.ok, messageId: r.messageId } });
  return r.ok ? { ok: true } : { ok: false, message: ERROS[r.error ?? ''] ?? r.error ?? 'O WhatsApp não aceitou a mensagem. Tente de novo.' };
}

const ERROS: Record<string, string> = {
  'patient-unavailable': REVIEW_BLOCK_TEXT.INACTIVE,
  'patient-opted-out': REVIEW_BLOCK_TEXT.OPTED_OUT,
  'patient-without-phone': 'Este paciente não tem telefone na ficha.',
  'review-unavailable': 'Aguardando a Meta aprovar o texto do convite. Veja em Configurações, na aba Comunicação.',
  'send-failed': 'O WhatsApp não aceitou a mensagem. Tente de novo.',
};

export interface ReviewState {
  /** O convite deste atendimento, se já saiu ou tentou sair. */
  invite: { at: string; status: string } | null;
  /** Por que o botão não funciona agora, ou null. */
  problem: string | null;
}

/** O que a janela do agendamento mostra. Nulo: não é hora de falar de avaliação. */
export async function reviewState(tenantId: string, a: { id: string; status: string; unitId: string | null; patientId: string }, now: Date = new Date()): Promise<ReviewState | null> {
  if (a.status !== 'ATTENDED' || !(await googleReviewEnabled(tenantId))) return null;
  const [{ everyMonths }, linkDe, paciente, convites, aprovado] = await Promise.all([
    reviewSettings(tenantId),
    reviewLinks(tenantId),
    prisma.patient.findFirst({ where: { id: a.patientId, tenantId }, select: { active: true, deletedAt: true, whatsappOptOut: true } }),
    prisma.reviewInvite.findMany({ where: { tenantId, patientId: a.patientId }, orderBy: { createdAt: 'desc' }, take: 6, select: { appointmentId: true, sent: true, messageId: true, createdAt: true } }),
    clinicTemplatesEnabled(tenantId).then((on) => (on ? approvedClinicTemplate(tenantId, 'REVIEW') : null)),
  ]);
  const ids = convites.map((c) => c.messageId).filter((x): x is string => Boolean(x));
  const linhas = new Map(ids.length ? (await prisma.whatsAppMessage.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, status: true } })).map((m) => [m.id, m.status as string]) : []);
  const situacao = (c: (typeof convites)[number]) => inviteStatus(c.sent, c.messageId ? linhas.get(c.messageId) : null);
  const deste = convites.find((c) => c.appointmentId === a.id);
  const ultimo = convites.find((c) => situacao(c) !== 'FAILED');
  const motivo = reviewBlock({ status: a.status, hasLink: Boolean(linkDe(a.unitId)), optedOut: paciente?.whatsappOptOut ?? true, patientActive: Boolean(paciente?.active && !paciente.deletedAt), lastInviteAt: ultimo?.createdAt ?? null }, everyMonths, now);
  return {
    invite: deste ? { at: deste.createdAt.toISOString(), status: situacao(deste) } : null,
    problem: motivo ? REVIEW_BLOCK_TEXT[motivo] : aprovado ? null : ERROS['review-unavailable'],
  };
}

async function reviewTenants(tenantId?: string): Promise<string[]> {
  const sessoes = await prisma.whatsAppSession.findMany({ where: { ...(tenantId ? { tenantId } : {}), notifyReview: true, tenant: { whatsappCloudAccount: { active: true } } }, select: { tenantId: true } });
  const ligadas: string[] = [];
  for (const s of sessoes) {
    if ((await googleReviewEnabled(s.tenantId)) && (await clinicTemplatesEnabled(s.tenantId)) && (await approvedClinicTemplate(s.tenantId, 'REVIEW'))) ligadas.push(s.tenantId);
  }
  if (!ligadas.length) return [];
  const semPlano = await readonlyTenants(ligadas);
  return ligadas.filter((t) => !semPlano.has(t));
}

/** Atendimentos que chegaram na hora do convite. */
export async function reviewCandidates(tenantId: string, now: Date): Promise<string[]> {
  const { afterHours, everyMonths } = await reviewSettings(tenantId);
  const linkDe = await reviewLinks(tenantId);
  const ags = await prisma.appointment.findMany({
    where: {
      tenantId,
      status: 'ATTENDED',
      // Com folga para a noite, o fuso e a duração do atendimento. A hora certa é conferida abaixo.
      startTime: { gte: new Date(now.getTime() - afterHours * HORA - FOLGA_MS - 36 * HORA), lte: now },
      reviewInvite: null,
      patient: { active: true, deletedAt: null, whatsappOptOut: false, reviewInvites: { none: { sent: true, createdAt: { gt: monthsBefore(now, everyMonths) } } } },
    },
    select: { id: true, unitId: true, endTime: true, finishedAt: true },
    orderBy: { startTime: 'asc' },
    take: 500,
  });
  return ags
    .filter((a) => {
      if (!linkDe(a.unitId)) return false;
      const hora = daytime(new Date((a.finishedAt ?? wallToInstant(a.endTime)).getTime() + afterHours * HORA)).getTime();
      return now.getTime() >= hora && now.getTime() < hora + FOLGA_MS && daytime(now).getTime() === now.getTime();
    })
    .map((a) => a.id);
}

export async function sendReviewInvites(now: Date = new Date(), opts: { budgetMs?: number; tenantId?: string } = {}): Promise<{ sent: number; failed: number }> {
  const deadline = Date.now() + (opts.budgetMs ?? 5_000);
  const conta = { sent: 0, failed: 0 };
  for (const tenantId of await reviewTenants(opts.tenantId)) {
    if (Date.now() >= deadline) break;
    await runWithinBudget(await reviewCandidates(tenantId, now), 3, deadline, async (id) => {
      const r = await inviteToReview(tenantId, id, 'AUTO', null, now).catch(() => null);
      if (r?.ok) conta.sent++;
      else conta.failed++;
    });
  }
  return conta;
}
