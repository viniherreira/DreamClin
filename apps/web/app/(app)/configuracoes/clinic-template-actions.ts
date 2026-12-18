'use server';

import { revalidatePath } from 'next/cache';
import { getTenantClient, prisma } from '@clinicaiq/db';
import { buildBirthdayBody } from '@clinicaiq/whatsapp';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { refreshAgendaTemplates } from '@/lib/agenda-templates-sync';
import { clinicTemplateView, submitClinicTemplate, type ClinicSubmit, type ClinicTemplateView } from '@/lib/clinic-templates-sync';
import { DEFAULT_PROSTHESIS_TEXT, DEFAULT_QUOTE_TEXT, DEFAULT_REFERRAL_TEXT, DEFAULT_RETURN_TEXT, DEFAULT_REVIEW_TEXT } from '@/lib/clinic-templates';
import { activeCloudAccount } from '@/lib/cloud-account';
import { aestheticToolsEnabled, clinicTemplatesEnabled, googleReviewEnabled, referralsEnabled } from '@/lib/feature-flags';
import { requireCapability } from '@/lib/guard';
import { hasProsthetics } from '@/lib/prosthetics-server';

/**
 * Configurações › Comunicação › Orçamento, aniversário e retorno. Mandar um texto para a
 * Meta aprovar só acontece quando alguém da clínica clica.
 */

export interface ClinicTemplatesData {
  quote: ClinicTemplateView & { draft: string };
  birthday: ClinicTemplateView & { draft: string; on: boolean };
  /** Aviso de retorno por procedimento. Nulo enquanto não está liberado. */
  returns: (ClinicTemplateView & { draft: string; on: boolean }) | null;
  /** "Sua prótese chegou". Nulo na estética e enquanto não está liberado. */
  prosthesis: (ClinicTemplateView & { draft: string }) | null;
  /** Agradecimento a quem indicou. Nulo enquanto não está liberado. */
  referral: (ClinicTemplateView & { draft: string }) | null;
  /** Convite para avaliar no Google. Nulo enquanto não está liberado. */
  review: (ClinicTemplateView & { draft: string }) | null;
}

/** Nulo quando a novidade não está liberada ou a clínica não tem a API oficial. */
export async function getClinicTemplates(): Promise<ClinicTemplatesData | null> {
  const { tenantId } = await requireCapability('configuracoes');
  if (!(await clinicTemplatesEnabled(tenantId)) || !(await activeCloudAccount(tenantId))) return null;
  await refreshAgendaTemplates(tenantId).catch(() => undefined);
  const [quote, birthday, sessao, retorno, protese, indicacao, avaliacao] = await Promise.all([
    clinicTemplateView(tenantId, 'QUOTE_SENT'),
    clinicTemplateView(tenantId, 'BIRTHDAY'),
    getTenantClient(tenantId).whatsAppSession.findFirst({ select: { notifyBirthday: true, birthdayMessage: true, notifyReturn: true } }),
    aestheticToolsEnabled(tenantId).then((on) => (on ? clinicTemplateView(tenantId, 'RETURN') : null)),
    hasProsthetics(tenantId).then((on) => (on ? clinicTemplateView(tenantId, 'PROSTHESIS') : null)),
    referralsEnabled(tenantId).then((on) => (on ? clinicTemplateView(tenantId, 'REFERRAL') : null)),
    googleReviewEnabled(tenantId).then((on) => (on ? clinicTemplateView(tenantId, 'REVIEW') : null)),
  ]);
  return {
    quote: { ...quote, draft: quote.latest?.sourceText ?? DEFAULT_QUOTE_TEXT },
    birthday: {
      ...birthday,
      draft: birthday.latest?.sourceText ?? sessao?.birthdayMessage ?? buildBirthdayBody({ patientName: '{nome}', clinicName: '{clinica}' }),
      on: sessao?.notifyBirthday ?? false,
    },
    returns: retorno && { ...retorno, draft: retorno.latest?.sourceText ?? DEFAULT_RETURN_TEXT, on: sessao?.notifyReturn ?? false },
    prosthesis: protese && { ...protese, draft: protese.latest?.sourceText ?? DEFAULT_PROSTHESIS_TEXT },
    referral: indicacao && { ...indicacao, draft: indicacao.latest?.sourceText ?? DEFAULT_REFERRAL_TEXT },
    review: avaliacao && { ...avaliacao, draft: avaliacao.latest?.sourceText ?? DEFAULT_REVIEW_TEXT },
  };
}

async function guarda(): Promise<{ ok: true; tenantId: string; userId: string | null } | { ok: false; message: string }> {
  const { tenantId, userId } = await requireCapability('configuracoes');
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'configuracoes'));
  if (bloqueio) return { ok: false, message: bloqueio };
  if (!(await clinicTemplatesEnabled(tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  return { ok: true, tenantId, userId };
}

export async function submitClinicText(purpose: 'QUOTE_SENT' | 'BIRTHDAY' | 'RETURN' | 'PROSTHESIS' | 'REFERRAL' | 'REVIEW', text: string): Promise<ClinicSubmit> {
  const g = await guarda();
  if (!g.ok) return g;
  if (!['QUOTE_SENT', 'BIRTHDAY', 'RETURN', 'PROSTHESIS', 'REFERRAL', 'REVIEW'].includes(purpose)) return { ok: false, message: 'Mensagem desconhecida.' };
  if (purpose === 'RETURN' && !(await aestheticToolsEnabled(g.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  if (purpose === 'PROSTHESIS' && !(await hasProsthetics(g.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  if (purpose === 'REFERRAL' && !(await referralsEnabled(g.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  if (purpose === 'REVIEW' && !(await googleReviewEnabled(g.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  const limpo = String(text).slice(0, 1000).trim();
  const r = await submitClinicTemplate(g.tenantId, purpose, limpo);
  if (!r.ok) return r;
  // A tela de aniversariantes usa o mesmo texto.
  if (purpose === 'BIRTHDAY') {
    await prisma.whatsAppSession.upsert({ where: { tenantId: g.tenantId }, create: { tenantId: g.tenantId, birthdayMessage: limpo }, update: { birthdayMessage: limpo } });
  }
  await getTenantClient(g.tenantId).auditLog.create({
    data: { tenantId: g.tenantId, userId: g.userId, action: 'TEMPLATE_SUBMIT', entity: 'MessageTemplate', entityId: purpose, metadata: { mandado: r.submitted } },
  });
  revalidatePath('/configuracoes');
  return r;
}

export async function setReturnOn(on: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await guarda();
  if (!g.ok) return g;
  if (!(await aestheticToolsEnabled(g.tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  await prisma.whatsAppSession.upsert({ where: { tenantId: g.tenantId }, create: { tenantId: g.tenantId, notifyReturn: on === true }, update: { notifyReturn: on === true } });
  revalidatePath('/configuracoes');
  return { ok: true };
}

export async function setBirthdayOn(on: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await guarda();
  if (!g.ok) return g;
  await prisma.whatsAppSession.upsert({ where: { tenantId: g.tenantId }, create: { tenantId: g.tenantId, notifyBirthday: on === true }, update: { notifyBirthday: on === true } });
  revalidatePath('/configuracoes');
  revalidatePath('/whatsapp');
  return { ok: true };
}
