import 'server-only';

import { cache } from 'react';
import { tenantSubscriptionRow } from './subscription-row';

/**
 * Bandeira do paciente e da agenda novos (spec 2026-11-18).
 *
 * Como o financeiro: novidade aparece primeiro só na conta em cortesia do dono;
 * `PACIENTE_AGENDA=todos` na Vercel libera para todas as clínicas. Desligada, a
 * clínica segue nas telas antigas, e as colunas novas (todas opcionais) ficam
 * sem uso.
 */
export const pacienteAgendaEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.PACIENTE_AGENDA === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do contador das mensagens de atendimento grátis do mês (Canais).
 * Primeiro só na conta em cortesia do dono; `WHATSAPP_USO=todos` na Vercel
 * libera para todas as clínicas.
 */
export const whatsappUsageEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.WHATSAPP_USO === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do botão "Enviar ao paciente" no orçamento (link para aceitar ou
 * recusar). Primeiro só na conta em cortesia do dono; `ORCAMENTO_LINK=todos`
 * na Vercel libera para todas as clínicas.
 */
export const quoteLinkEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.ORCAMENTO_LINK === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do Google Ads (conexão em Canais e a aba Google em Anúncios).
 * Primeiro só na conta em cortesia do dono; `GOOGLE_ADS=todos` na Vercel
 * libera para todas as clínicas.
 */
export const googleAdsEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.GOOGLE_ADS === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira dos modelos oficiais de orçamento, aniversário e campanhas. Primeiro
 * só na conta em cortesia do dono; `WHATSAPP_MODELOS=todos` na Vercel libera
 * para todas as clínicas.
 */
export const clinicTemplatesEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.WHATSAPP_MODELOS === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});
