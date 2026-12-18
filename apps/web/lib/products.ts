/**
 * Os três produtos à venda e o que cada um liga. Puro: a cobrança, o cadastro,
 * a tela de plano e a página de vendas leem daqui.
 *
 * O produto não é gravado: sai das duas bandeiras da assinatura
 * (`clinicEnabled` e `crmEnabled`). Assim não existe um terceiro campo que
 * possa discordar dos módulos que de fato estão ligados.
 * Spec: docs/specs/2026-10-26-planos-teste-e-funis-design.md
 */

export type Product = 'AGENDA' | 'CRM' | 'COMPLETO';
export type Tier = 'ESSENCIAL' | 'PROFISSIONAL' | 'CLINICA';

/** Na ordem da vitrine: o Completo primeiro, é o que a maioria leva. */
export const PRODUCTS: readonly Product[] = ['COMPLETO', 'AGENDA', 'CRM'];
export const TIERS: readonly Tier[] = ['ESSENCIAL', 'PROFISSIONAL', 'CLINICA'];

export const PRODUCT_INFO: Record<Product, { name: string; tagline: string; includes: string[] }> = {
  COMPLETO: {
    name: 'Completo',
    tagline: 'Agenda e CRM integrados: o funil anda sozinho com a agenda.',
    includes: ['Tudo da Agenda', 'Tudo do CRM', 'Funil que anda com a agenda e os orçamentos'],
  },
  AGENDA: {
    name: 'Agenda',
    tagline: 'A rotina da clínica: agenda, prontuário, orçamentos e financeiro.',
    includes: [
      'Agenda por profissional e agendamento online',
      'Pacientes e prontuário completo',
      'Orçamentos com link de aprovação e PDF',
      'Financeiro e relatórios',
      'Confirmação e lembretes no WhatsApp oficial',
    ],
  },
  CRM: {
    name: 'CRM',
    tagline: 'Captação de pacientes: funil, WhatsApp da equipe, robô e transmissões.',
    includes: [
      'Funis de captação em quadro',
      'Conversas do WhatsApp oficial com a equipe',
      'Robô de atendimento e transmissões',
      'Tarefas, painel de vendas e importação',
    ],
  },
};

export interface Modules {
  clinicEnabled: boolean;
  crmEnabled: boolean;
}

export function productOf(m: Modules): Product {
  if (m.clinicEnabled && m.crmEnabled) return 'COMPLETO';
  return m.clinicEnabled ? 'AGENDA' : 'CRM';
}

export function modulesOf(product: Product): Modules {
  return { clinicEnabled: product !== 'CRM', crmEnabled: product !== 'AGENDA' };
}

/**
 * Do que cada novidade depende. O tipo de clínica (Estética ou Odontologia) não
 * muda o preço: as novidades valem em todos os planos com Agenda, e as duas do
 * dinheiro precisam também do Financeiro completo.
 */
export type Feature = 'ESTETICA' | 'PROTESE' | 'INDICACAO' | 'REENVIO_CONFIRMACAO' | 'AVALIACAO_GOOGLE' | 'BLOQUEIO_PENDENCIA' | 'RECEITA_SAUDE';

export const FEATURE_NEEDS: Record<Feature, 'AGENDA' | 'FINANCEIRO_COMPLETO'> = {
  ESTETICA: 'AGENDA',
  PROTESE: 'AGENDA',
  INDICACAO: 'AGENDA',
  REENVIO_CONFIRMACAO: 'AGENDA',
  AVALIACAO_GOOGLE: 'AGENDA',
  BLOQUEIO_PENDENCIA: 'FINANCEIRO_COMPLETO',
  RECEITA_SAUDE: 'FINANCEIRO_COMPLETO',
};

/** O plano da clínica tem o que a novidade precisa? `finance` é o Financeiro completo ligado. */
export function featureInPlan(feature: Feature, has: { clinicEnabled: boolean; finance: boolean }): boolean {
  return has.clinicEnabled && (FEATURE_NEEDS[feature] === 'AGENDA' || has.finance);
}

/** O que a tabela `plans` guarda de preço. */
export interface PlanPrices {
  monthlyPriceCents: number;
  crmPackagePriceCents: number;
  crmOnlyPriceCents: number;
  crmIncludedSeats: number;
  crmSeatPriceCents: number;
}

/** O preço de vitrine de um produto num tamanho, com os usuários incluídos. */
export function productPriceCents(plan: PlanPrices, product: Product): number {
  if (product === 'AGENDA') return plan.monthlyPriceCents;
  if (product === 'CRM') return plan.crmOnlyPriceCents;
  return plan.monthlyPriceCents + plan.crmPackagePriceCents;
}

/** Quanto o Completo economiza frente a Agenda + CRM comprados separados. */
export function bundleSavingsCents(plan: PlanPrices): number {
  return Math.max(0, plan.monthlyPriceCents + plan.crmOnlyPriceCents - productPriceCents(plan, 'COMPLETO'));
}

/** O produto existe nesse tamanho? (Sem preço do CRM sozinho, o CRM não é vendido.) */
export const productAvailable = (plan: PlanPrices, product: Product) =>
  product === 'AGENDA' || (product === 'CRM' ? plan.crmOnlyPriceCents > 0 : plan.crmPackagePriceCents > 0);

/** Os endereços (`?plano=completo&tamanho=profissional`) usam minúsculas sem acento. */
export function parseProduct(value: unknown): Product | null {
  const v = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return (PRODUCTS as readonly string[]).includes(v) ? (v as Product) : null;
}

export function parseTier(value: unknown): Tier | null {
  const v = typeof value === 'string' ? value.trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '') : '';
  return (TIERS as readonly string[]).includes(v) ? (v as Tier) : null;
}

export const productSlug = (p: Product) => p.toLowerCase();
export const tierSlug = (t: Tier) => t.toLowerCase();

/** O que o site manda para o cadastro quando a pessoa escolhe um plano. */
export const DEFAULT_CHOICE: { product: Product; tier: Tier } = { product: 'COMPLETO', tier: 'PROFISSIONAL' };

/** `months` é o prazo que estava na vitrine (3, 6 ou 12): segue com a pessoa até a tela de Plano. */
export function signUpHref(product: Product, tier: Tier, months?: number): string {
  return `/sign-up?plano=${productSlug(product)}&tamanho=${tierSlug(tier)}${months ? `&prazo=${months}` : ''}`;
}

const brl0 = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

/** O que a vitrine (site e tela de Plano) precisa de um tamanho. */
export interface PlanShowcase extends PlanPrices {
  description: string;
  maxProfessionals: number | null;
  campaignsEnabled: boolean;
  advancedReports: boolean;
}

/** O que um tamanho inclui em cada produto: profissionais na agenda, usuários no CRM. */
export function planFeatures(plan: PlanShowcase, product: Product): string[] {
  const profs =
    plan.maxProfessionals === null
      ? 'Profissionais ilimitados'
      : `${plan.maxProfessionals} ${plan.maxProfessionals > 1 ? 'profissionais' : 'profissional'}`;
  const users = `${plan.crmIncludedSeats} ${plan.crmIncludedSeats === 1 ? 'usuário' : 'usuários'} no CRM (${brl0(plan.crmSeatPriceCents)} cada a mais)`;
  const extras = [plan.campaignsEnabled ? 'Campanhas em massa' : null, plan.advancedReports ? 'Relatórios completos' : null];
  const lista =
    product === 'AGENDA'
      ? [profs, 'Agenda, pacientes e prontuário', 'Orçamentos com link e PDF', 'Confirmação e lembretes no WhatsApp oficial', ...extras]
      : product === 'CRM'
        ? [users, 'Funis de captação em quadro', 'Conversas do WhatsApp oficial com a equipe', 'Robô de atendimento e transmissões']
        : [profs, users, 'Tudo da Agenda e do CRM', 'Funil que anda sozinho com a agenda e os orçamentos', ...extras];
  return lista.filter((f): f is string => f !== null);
}

/** A frase do tamanho. No CRM conta pessoas atendendo, não profissionais. */
export function tierPitch(plan: PlanShowcase, product: Product): string {
  if (product !== 'CRM') return plan.description;
  return plan.crmIncludedSeats === 1
    ? 'Para quem atende o WhatsApp da clínica sozinho.'
    : `Para equipes de até ${plan.crmIncludedSeats} pessoas atendendo no CRM.`;
}
