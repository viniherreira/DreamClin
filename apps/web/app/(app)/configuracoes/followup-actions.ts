'use server';

import { revalidatePath } from 'next/cache';
import { getTenantClient, prisma, Prisma } from '@clinicaiq/db';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { approvedAgendaTemplate } from '@/lib/agenda-templates-sync';
import { approvedClinicTemplate } from '@/lib/clinic-templates-sync';
import { activeCloudAccount } from '@/lib/cloud-account';
import { readResendRules, resendRulesProblem, type ResendRule } from '@/lib/confirmation-resend';
import { confirmationResendEnabled, googleReviewEnabled } from '@/lib/feature-flags';
import { currentAccess } from '@/lib/guard';
import { checkReviewLink, REVIEW_AFTER_HOURS, REVIEW_EVERY_MONTHS } from '@/lib/review-invites';
import { reviewSettings } from '@/lib/review-invites-server';
import { listUnits } from '@/lib/units';
import { z } from '@/lib/zod';

/** Configurações do reenvio da confirmação e do convite de avaliação no Google. */

type Result = { ok: true } | { ok: false; message: string };

/** Por que nada sai ainda, mesmo ligado. Nulo: está tudo pronto. */
export type Waiting = 'NO_WHATSAPP' | 'META' | null;

async function guard(enabled: (tenantId: string) => Promise<boolean>): Promise<{ ok: true; tenantId: string; userId: string } | { ok: false; message: string }> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Entre de novo.' };
  if (!(await enabled(acesso.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  const bloqueio = (await writeBlocked(acesso.tenantId)) ?? (await capabilityBlocked(acesso.tenantId, 'configuracoes'));
  return bloqueio ? { ok: false, message: bloqueio } : { ok: true, tenantId: acesso.tenantId, userId: acesso.userId };
}

async function waitingFor(tenantId: string, approved: (tenantId: string) => Promise<unknown>): Promise<Waiting> {
  if (!(await activeCloudAccount(tenantId))) return 'NO_WHATSAPP';
  return (await approved(tenantId)) ? null : 'META';
}

// ─── Reenvio da confirmação ──────────────────────────────────────────────────

export interface ResendSettings {
  rules: ResendRule[];
  /** O reenvio usa o texto do lembrete: com ele desligado, nada sai. */
  reminderOn: boolean;
  waiting: Waiting;
}

/** Nulo quando a função não está liberada ou a pessoa não configura. */
export async function getResendSettings(): Promise<ResendSettings | null> {
  const acesso = await currentAccess();
  if (!acesso || !(await confirmationResendEnabled(acesso.tenantId)) || (await capabilityBlocked(acesso.tenantId, 'configuracoes'))) return null;
  const s = await prisma.whatsAppSession.findUnique({ where: { tenantId: acesso.tenantId }, select: { resendRules: true, notifyReminder: true } });
  return {
    rules: readResendRules(s?.resendRules),
    reminderOn: s?.notifyReminder ?? true,
    waiting: await waitingFor(acesso.tenantId, (t) => approvedAgendaTemplate(t, 'APPOINTMENT_REMINDER')),
  };
}

const rulesSchema = z.array(z.object({ when: z.enum(['AFTER', 'BEFORE']), hours: z.number().int() })).max(10);

export async function saveResendRules(input: ResendRule[]): Promise<Result> {
  const g = await guard(confirmationResendEnabled);
  if (!g.ok) return g;
  const parsed = rulesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Confira as horas de cada reenvio.' };
  const problema = resendRulesProblem(parsed.data);
  if (problema) return { ok: false, message: problema };
  const resendRules = parsed.data.length ? (parsed.data as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  await prisma.whatsAppSession.upsert({ where: { tenantId: g.tenantId }, create: { tenantId: g.tenantId, resendRules }, update: { resendRules } });
  await getTenantClient(g.tenantId).auditLog.create({
    data: { tenantId: g.tenantId, userId: g.userId, action: 'CONFIRMATION_RESEND_CHANGED', entity: 'WhatsAppSession', entityId: g.tenantId, metadata: { reenvios: parsed.data } },
  });
  revalidatePath('/configuracoes');
  return { ok: true };
}

// ─── Avaliação no Google ─────────────────────────────────────────────────────

export interface ReviewSettings {
  units: { id: string; name: string; url: string | null }[];
  on: boolean;
  afterHours: number;
  everyMonths: number;
  waiting: Waiting;
}

export async function getReviewSettings(): Promise<ReviewSettings | null> {
  const acesso = await currentAccess();
  if (!acesso || !(await googleReviewEnabled(acesso.tenantId)) || (await capabilityBlocked(acesso.tenantId, 'configuracoes'))) return null;
  const units = (await listUnits(acesso.tenantId)).filter((u) => u.active || u.googleReviewUrl);
  return {
    units: units.map((u) => ({ id: u.id, name: u.name, url: u.googleReviewUrl })),
    ...(await reviewSettings(acesso.tenantId)),
    waiting: await waitingFor(acesso.tenantId, (t) => approvedClinicTemplate(t, 'REVIEW')),
  };
}

const reviewSchema = z.object({
  links: z.array(z.object({ id: z.string(), url: z.string().max(500) })).max(50),
  on: z.boolean(),
  afterHours: z.number().int().min(REVIEW_AFTER_HOURS.min).max(REVIEW_AFTER_HOURS.max),
  everyMonths: z.number().int().min(REVIEW_EVERY_MONTHS.min).max(REVIEW_EVERY_MONTHS.max),
});

export interface ReviewInput {
  links: { id: string; url: string }[];
  on: boolean;
  afterHours: number;
  everyMonths: number;
}

export async function saveReviewSettings(input: ReviewInput): Promise<Result> {
  const g = await guard(googleReviewEnabled);
  if (!g.ok) return g;
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: `Use de ${REVIEW_AFTER_HOURS.min} a ${REVIEW_AFTER_HOURS.max} horas e de ${REVIEW_EVERY_MONTHS.min} a ${REVIEW_EVERY_MONTHS.max} meses.` };
  }
  const { links, on, afterHours, everyMonths } = parsed.data;
  const units = await listUnits(g.tenantId);
  const novos = new Map<string, string | null>();
  for (const l of links) {
    const unidade = units.find((u) => u.id === l.id);
    if (!unidade) return { ok: false, message: 'Unidade não encontrada.' };
    const r = checkReviewLink(l.url);
    if (!r.ok) return { ok: false, message: units.length > 1 ? `${unidade.name}: ${r.message}` : r.message };
    novos.set(l.id, r.url);
  }
  const algumLink = units.some((u) => (novos.has(u.id) ? novos.get(u.id) : u.googleReviewUrl));
  if (on && !algumLink) return { ok: false, message: 'Para mandar o convite sozinho, cadastre o link do Google.' };

  const dados = { notifyReview: on, reviewAfterHours: afterHours, reviewEveryMonths: everyMonths };
  await prisma.$transaction([
    ...[...novos].map(([id, url]) => prisma.clinicUnit.updateMany({ where: { id, tenantId: g.tenantId }, data: { googleReviewUrl: url } })),
    prisma.whatsAppSession.upsert({ where: { tenantId: g.tenantId }, create: { tenantId: g.tenantId, ...dados }, update: dados }),
    prisma.auditLog.create({
      data: { tenantId: g.tenantId, userId: g.userId, action: 'REVIEW_INVITE_SETTINGS', entity: 'WhatsAppSession', entityId: g.tenantId, metadata: { sozinho: on, horas: afterHours, meses: everyMonths } },
    }),
  ]);
  revalidatePath('/configuracoes');
  return { ok: true };
}
