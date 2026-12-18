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

/**
 * Bandeira do tipo de clínica (Odontologia ou Estética, spec 2026-12-15). A
 * troca em Configurações aparece primeiro só na conta em cortesia do dono;
 * `TIPO_DE_CLINICA=todos` na Vercel libera para todas e liga a pergunta no
 * cadastro. O tipo já gravado vale sempre, com ou sem a bandeira.
 */
export const clinicTypeEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (clinicTypeAtSignUp()) return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/** No cadastro ainda não existe clínica: só a liberação geral conta. */
export const clinicTypeAtSignUp = (): boolean => process.env.TIPO_DE_CLINICA === 'todos';

/**
 * Bandeira das ferramentas da clínica de estética (ficha de avaliação, produtos
 * e lotes, mapa de aplicação). Primeiro só na conta em cortesia do dono;
 * `ESTETICA_FERRAMENTAS=todos` na Vercel libera para todas as de estética.
 */
export const aestheticToolsEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.ESTETICA_FERRAMENTAS === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do controle de prótese com o laboratório, só nas clínicas de
 * odontologia. Primeiro só na conta em cortesia do dono; `PROTESE=todos` na
 * Vercel libera para todas.
 */
export const prostheticsEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.PROTESE === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do controle de indicação (quadro, link de cada paciente e
 * recompensa). Primeiro só na conta em cortesia do dono; `INDICACAO=todos` na
 * Vercel libera para todas. Quem indicou é guardado sempre, com ou sem ela.
 */
export const referralsEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.INDICACAO === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do reenvio da confirmação a quem não respondeu. Primeiro só na conta
 * em cortesia do dono; `REENVIO_CONFIRMACAO=todos` na Vercel libera para todas.
 */
export const confirmationResendEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.REENVIO_CONFIRMACAO === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do convite para avaliar a clínica no Google. Primeiro só na conta em
 * cortesia do dono; `AVALIACAO_GOOGLE=todos` na Vercel libera para todas.
 */
export const googleReviewEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.AVALIACAO_GOOGLE === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do bloqueio por pendência ao agendar e do selo financeiro do
 * paciente. Também precisa do Financeiro completo (`debtBlockOn`). Primeiro só na
 * conta em cortesia do dono; `BLOQUEIO_INADIMPLENCIA=todos` na Vercel libera para todas.
 */
export const debtBlockEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.BLOQUEIO_INADIMPLENCIA === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});

/**
 * Bandeira do arquivo do Receita Saúde (Carnê-Leão). Também precisa do
 * Financeiro completo (`healthReceiptOn`). Primeiro só na
 * conta em cortesia do dono; `RECEITA_SAUDE=todos` na Vercel libera para todas.
 */
export const receitaSaudeEnabled = cache(async (tenantId: string): Promise<boolean> => {
  if (process.env.RECEITA_SAUDE === 'todos') return true;
  const sub = await tenantSubscriptionRow(tenantId).catch(() => null);
  return Boolean(sub?.complimentary);
});
