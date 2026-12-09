import { productOf, productPriceCents, type PlanPrices, type Product, type Tier } from './products';
import { NO_SUBSCRIPTION, resolveAccess, type SubscriptionStatus } from './subscription';
import { planForTerm, termOf } from './terms';

/**
 * Os números do painel do DreamClin (`/admin`), calculados sem banco.
 *
 * A situação de cada clínica sai de `resolveAccess`, a mesma regra que decide o
 * acesso dela: o status gravado pode estar um dia atrasado (a reconciliação
 * roda uma vez por dia), e o painel não pode dizer "em teste" para quem a
 * própria clínica já vê como "teste encerrado".
 */

export type Situacao =
  | 'pagante'
  | 'em_aberto'
  | 'teste'
  | 'teste_encerrado'
  | 'suspensa'
  | 'cancelada'
  | 'cortesia'
  | 'sem_plano';

export const SITUACAO_LABEL: Record<Situacao, string> = {
  pagante: 'Pagante',
  em_aberto: 'Fatura em aberto',
  teste: 'Em teste',
  teste_encerrado: 'Teste encerrado',
  suspensa: 'Suspensa',
  cancelada: 'Cancelada',
  cortesia: 'Cortesia',
  sem_plano: 'Sem plano',
};

/** Ordem dos cartões e do filtro. */
export const SITUACOES: readonly Situacao[] = [
  'pagante',
  'em_aberto',
  'teste',
  'teste_encerrado',
  'suspensa',
  'cancelada',
  'cortesia',
  'sem_plano',
];

export interface SubscriptionRow {
  tier: Tier;
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  graceEndsAt: Date | null;
  cancelledAt: Date | null;
  complimentary: boolean;
  asaasSubscriptionId: string | null;
  clinicEnabled: boolean;
  crmEnabled: boolean;
  billedValueCents: number | null;
  /** Prazo do plano, em meses. O valor mandado ao Asaas é o do período inteiro. */
  termMonths: number;
  plan: PlanPrices & { name: string };
}

export interface ClinicRow {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  createdAt: Date;
  subscription: SubscriptionRow | null;
  activeUsers: number;
  patients: number;
  appointments30d: number;
  leads: number;
  whatsappConnected: boolean;
  lastActivityAt: Date | null;
  /** Profissionais ativos cadastrados. */
  professionals: number;
  /** Já marcou alguma consulta, em qualquer data. */
  hasAppointment: boolean;
  /** Alguma fatura já foi paga. */
  everPaid: boolean;
}

export interface ClinicView extends ClinicRow {
  situacao: Situacao;
  product: Product | null;
  /** Dias até o fim do teste ou da tolerância; null quando não há prazo. */
  daysLeft: number | null;
  /** Mensalidade que a clínica paga (ou pagaria) hoje. Null sem plano. */
  monthlyCents: number | null;
  /** Conta na receita recorrente: pagante ou com a fatura em aberto. */
  paying: boolean;
}

export function situacaoOf(sub: SubscriptionRow | null, now: Date): { situacao: Situacao; daysLeft: number | null } {
  if (!sub) return { situacao: 'sem_plano', daysLeft: NO_SUBSCRIPTION.daysLeft };
  const a = resolveAccess({ ...sub, billingLinked: Boolean(sub.asaasSubscriptionId) }, now);
  if (a.complimentary) return { situacao: 'cortesia', daysLeft: null };
  if (a.trialEnded) return { situacao: 'teste_encerrado', daysLeft: null };
  if (a.status === 'TRIALING') return { situacao: 'teste', daysLeft: a.daysLeft };
  if (a.status === 'CANCELLED') return { situacao: 'cancelada', daysLeft: a.daysLeft };
  if (a.inGrace) return { situacao: 'em_aberto', daysLeft: a.daysLeft };
  if (a.level === 'readonly') return { situacao: 'suspensa', daysLeft: null };
  return { situacao: 'pagante', daysLeft: a.daysLeft };
}

/**
 * Quanto a clínica rende por mês: o valor do período que vai para o Asaas
 * (plano + usuários do CRM) dividido pelos meses do prazo; sem ele, o preço de
 * tabela do produto naquele prazo. Estimativa: um desconto combinado direto no
 * Asaas não aparece aqui.
 */
export function monthlyCentsOf(sub: SubscriptionRow): number {
  const months = termOf(sub.termMonths).months;
  if (sub.billedValueCents !== null) return Math.round(sub.billedValueCents / months);
  return productPriceCents(planForTerm(sub.plan, months), productOf(sub));
}

export function viewClinic(row: ClinicRow, now: Date): ClinicView {
  const { situacao, daysLeft } = situacaoOf(row.subscription, now);
  const sub = row.subscription;
  return {
    ...row,
    situacao,
    daysLeft,
    product: sub ? productOf(sub) : null,
    monthlyCents: sub && situacao !== 'cortesia' ? monthlyCentsOf(sub) : null,
    paying: situacao === 'pagante' || situacao === 'em_aberto',
  };
}

export interface MonthCount {
  /** aaaa-mm */
  month: string;
  label: string;
  count: number;
}

export interface Summary {
  total: number;
  bySituacao: Record<Situacao, number>;
  /** Novas nos últimos 30 dias. */
  new30d: number;
  /** Clínicas criadas por mês, os últimos `months` meses, do mais antigo ao atual. */
  createdByMonth: MonthCount[];
  /** Receita recorrente mensal estimada: pagantes + fatura em aberto. */
  mrrCents: number;
  mrrByProduct: Record<Product, { clinics: number; cents: number }>;
  mrrByTier: Record<Tier, { clinics: number; cents: number }>;
  /** Teste terminando em até 7 dias, do mais urgente ao menos. */
  trialsEndingSoon: ClinicView[];
  /** Usaram algo nos últimos 7 dias. */
  active7d: number;
  activation: Activation;
  /** Pagantes e em teste sem uso há `RISK_DAYS` dias, de quem sumiu há mais tempo. */
  atRisk: ClinicView[];
}

/** Cada passo conta quem chegou até ele, independente dos outros. */
export interface Activation {
  created: number;
  withProfessional: number;
  withAppointment: number;
  withWhatsapp: number;
  subscribed: number;
  /** Clínicas cujo teste já acabou (fora as cortesias). */
  trialsEnded: number;
  /** Dessas, quantas assinaram. */
  trialsConverted: number;
}

export const RISK_DAYS = 14;

/** Assinou: tem assinatura no Asaas, já pagou alguma fatura ou está em dia. */
export function subscribed(c: ClinicView): boolean {
  return Boolean(c.subscription?.asaasSubscriptionId) || c.everPaid || c.situacao === 'pagante' || c.situacao === 'em_aberto';
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const DAY_MS = 86_400_000;

/** Mês no fuso de Brasília, que é o da clínica e o de quem lê o painel. */
function monthKey(d: Date): string {
  const br = new Date(d.getTime() - 3 * 3_600_000);
  return `${br.getUTCFullYear()}-${String(br.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function summarize(clinics: readonly ClinicView[], now: Date, months = 6): Summary {
  const bySituacao = Object.fromEntries(SITUACOES.map((s) => [s, 0])) as Record<Situacao, number>;
  const mrrByProduct: Summary['mrrByProduct'] = {
    COMPLETO: { clinics: 0, cents: 0 },
    AGENDA: { clinics: 0, cents: 0 },
    CRM: { clinics: 0, cents: 0 },
  };
  const mrrByTier: Summary['mrrByTier'] = {
    ESSENCIAL: { clinics: 0, cents: 0 },
    PROFISSIONAL: { clinics: 0, cents: 0 },
    CLINICA: { clinics: 0, cents: 0 },
  };

  // Os últimos meses, já com zero, para o gráfico não pular mês sem clínica nova.
  const br = new Date(now.getTime() - 3 * 3_600_000);
  const createdByMonth: MonthCount[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - i, 1));
    createdByMonth.push({
      month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: `${MESES[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`,
      count: 0,
    });
  }
  const porMes = new Map(createdByMonth.map((m) => [m.month, m]));

  let mrrCents = 0;
  let new30d = 0;
  let active7d = 0;
  for (const c of clinics) {
    bySituacao[c.situacao]++;
    if (now.getTime() - c.createdAt.getTime() <= 30 * DAY_MS) new30d++;
    if (c.lastActivityAt && now.getTime() - c.lastActivityAt.getTime() <= 7 * DAY_MS) active7d++;
    const m = porMes.get(monthKey(c.createdAt));
    if (m) m.count++;
    if (c.paying && c.monthlyCents !== null && c.product && c.subscription) {
      mrrCents += c.monthlyCents;
      mrrByProduct[c.product].clinics++;
      mrrByProduct[c.product].cents += c.monthlyCents;
      mrrByTier[c.subscription.tier].clinics++;
      mrrByTier[c.subscription.tier].cents += c.monthlyCents;
    }
  }

  const activation: Activation = {
    created: clinics.length,
    withProfessional: 0,
    withAppointment: 0,
    withWhatsapp: 0,
    subscribed: 0,
    trialsEnded: 0,
    trialsConverted: 0,
  };
  for (const c of clinics) {
    if (c.professionals > 0) activation.withProfessional++;
    if (c.hasAppointment) activation.withAppointment++;
    if (c.whatsappConnected) activation.withWhatsapp++;
    const assinou = subscribed(c);
    if (assinou) activation.subscribed++;
    const fimTeste = c.subscription?.trialEndsAt;
    if (c.situacao !== 'cortesia' && fimTeste && fimTeste <= now) {
      activation.trialsEnded++;
      if (assinou) activation.trialsConverted++;
    }
  }

  const limiteRisco = now.getTime() - RISK_DAYS * DAY_MS;
  const atRisk = clinics
    .filter(
      (c) =>
        (c.situacao === 'pagante' || c.situacao === 'em_aberto' || c.situacao === 'teste') &&
        (!c.lastActivityAt || c.lastActivityAt.getTime() < limiteRisco),
    )
    .sort((a, b) => (a.lastActivityAt?.getTime() ?? 0) - (b.lastActivityAt?.getTime() ?? 0));

  const trialsEndingSoon = clinics
    .filter((c) => c.situacao === 'teste' && c.daysLeft !== null && c.daysLeft <= 7)
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0));

  return {
    total: clinics.length,
    bySituacao,
    new30d,
    createdByMonth,
    mrrCents,
    mrrByProduct,
    mrrByTier,
    trialsEndingSoon,
    active7d,
    activation,
    atRisk,
  };
}
