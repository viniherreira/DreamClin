import type { Day } from './financeiro/dates';

/**
 * Controle de indicação (spec 2026-12-15, F5), puro e testado: as etapas, o que
 * faz cada uma acontecer, a recompensa e o relatório.
 *
 * A etapa sai do que já aconteceu na agenda, nos orçamentos e nos pagamentos. O
 * banco guarda a mais longe que a indicação alcançou, para ela nunca voltar:
 * reabrir um orçamento ou apagar um horário não desfaz o caminho.
 */

export const STAGES = ['RECEIVED', 'SCHEDULED', 'APPROVED', 'TREATMENT', 'CONFIRMED', 'REWARDED'] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (v: unknown): v is Stage => (STAGES as readonly unknown[]).includes(v);

export const STAGE_LABEL: Record<Stage, string> = {
  RECEIVED: 'Indicação recebida',
  SCHEDULED: 'Avaliação agendada',
  APPROVED: 'Orçamento aprovado',
  TREATMENT: 'Em tratamento',
  CONFIRMED: 'Indicação confirmada',
  REWARDED: 'Recompensada',
};

/** O que faz a indicação chegar em cada etapa, para a tela explicar. */
export const STAGE_HINT: Record<Stage, string> = {
  RECEIVED: 'A pessoa foi cadastrada ou entrou pelo link.',
  SCHEDULED: 'Tem ou já teve um horário marcado.',
  APPROVED: 'Aprovou um orçamento.',
  TREATMENT: 'Fez o primeiro procedimento ou pagou pela primeira vez.',
  CONFIRMED: 'Já foi atendida e já pagou.',
  REWARDED: 'Quem indicou já recebeu a recompensa.',
};

const rank = (s: Stage) => STAGES.indexOf(s);
export const furthest = (a: Stage, b: Stage): Stage => (rank(a) >= rank(b) ? a : b);
export const reached = (s: Stage, target: Stage): boolean => rank(s) >= rank(target);

/** O que a clínica já tem da pessoa indicada. */
export interface ReferralFacts {
  /** Algum horário, mesmo cancelado depois. */
  scheduled: boolean;
  /** Algum orçamento aprovado. */
  approved: boolean;
  /** Compareceu a algum horário. */
  attended: boolean;
  /** Compareceu a um horário depois de aprovar o orçamento: já não é a avaliação. */
  treated: boolean;
  /** Algum pagamento recebido. */
  paid: boolean;
}

export const NO_FACTS: ReferralFacts = { scheduled: false, approved: false, attended: false, treated: false, paid: false };

/** A etapa pelos fatos. "Recompensada" nunca sai daqui: é sempre a recepção que registra. */
export function stageFrom(f: ReferralFacts): Exclude<Stage, 'REWARDED'> {
  // Com orçamento, a visita que vale é a de depois da aprovação. Sem orçamento
  // (venda direta), basta ter vindo e pago.
  if (f.paid && (f.approved ? f.treated : f.attended)) return 'CONFIRMED';
  if (f.paid || f.treated) return 'TREATMENT';
  if (f.approved) return 'APPROVED';
  if (f.scheduled || f.attended) return 'SCHEDULED';
  return 'RECEIVED';
}

// ─── Recompensa ──────────────────────────────────────────────────────────────

export const REWARD_TYPES = ['DISCOUNT', 'GIFT', 'WALLET', 'OTHER'] as const;
export type RewardType = (typeof REWARD_TYPES)[number];
export const isRewardType = (v: unknown): v is RewardType => (REWARD_TYPES as readonly unknown[]).includes(v);

export const REWARD_LABEL: Record<RewardType, string> = {
  DISCOUNT: 'Desconto no próximo procedimento',
  GIFT: 'Brinde',
  WALLET: 'Crédito na carteira',
  OTHER: 'Outro',
};

export const MAX_REWARD_CENTS = 10_000_000;

export interface RewardInput {
  type: RewardType;
  amountCents: number | null;
  note: string | null;
}

/** O que falta para registrar, ou null. `referrerIsPatient`: só paciente tem carteira. */
export function rewardProblem(r: RewardInput, o: { referrerIsPatient: boolean; wallet: boolean }): string | null {
  if (!isRewardType(r.type)) return 'Escolha o tipo da recompensa.';
  if (r.amountCents !== null && (!Number.isInteger(r.amountCents) || r.amountCents < 0 || r.amountCents > MAX_REWARD_CENTS)) return 'Confira o valor.';
  if (r.type === 'WALLET') {
    if (!o.wallet) return 'A carteira faz parte do financeiro completo, que não está ligado nesta clínica.';
    if (!o.referrerIsPatient) return 'Quem indicou não é paciente da clínica, então não tem carteira. Escolha outro tipo.';
    if (!r.amountCents) return 'Informe o valor do crédito.';
  }
  if ((r.type === 'GIFT' || r.type === 'OTHER') && !r.note?.trim()) return r.type === 'GIFT' ? 'Escreva qual foi o brinde.' : 'Escreva qual foi a recompensa.';
  if ((r.note ?? '').length > 300) return 'A observação tem no máximo 300 letras.';
  return null;
}

/** A recompensa padrão da clínica (`Tenant.settings.referral`). Só sugere. */
export function readRewardRule(settings: unknown): RewardInput | null {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).referral : null;
  if (!raw || typeof raw !== 'object') return null;
  const { type, amountCents, note } = raw as Record<string, unknown>;
  if (!isRewardType(type)) return null;
  return {
    type,
    amountCents: typeof amountCents === 'number' && Number.isInteger(amountCents) && amountCents > 0 && amountCents <= MAX_REWARD_CENTS ? amountCents : null,
    note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 300) : null,
  };
}

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function rewardText(r: RewardInput): string {
  const base = r.type === 'OTHER' && r.note ? r.note : REWARD_LABEL[r.type];
  const valor = r.amountCents ? `${base}, ${brl(r.amountCents)}` : base;
  return r.note && r.type !== 'OTHER' ? `${valor} (${r.note})` : valor;
}

// ─── Cadastro ────────────────────────────────────────────────────────────────

/** A origem escolhida no cadastro é indicação? As origens são da clínica, então vale pelo nome. */
export const isReferralOrigin = (name: string | null | undefined): boolean =>
  /\bindica(cao|do|da|coes)\b/.test((name ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));

/** O token do link: 32 bytes em base64url. Nada mais chega a consultar o banco. */
export const isReferralToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

// ─── Relatório ───────────────────────────────────────────────────────────────

export interface ReportSource {
  referrerId: string | null;
  referrer: string;
  day: Day;
  stage: Stage;
  approved: boolean;
  /** Soma dos orçamentos aprovados da pessoa indicada. */
  approvedCents: number;
  /** Soma do que ela já pagou. */
  receivedCents: number;
  /** Ainda não agradecida. */
  toThank: boolean;
}

export interface RankingRow {
  referrerId: string | null;
  referrer: string;
  total: number;
  approved: number;
  approvedCents: number;
  receivedCents: number;
  rewarded: number;
  toThank: number;
}

export interface ReferralReport {
  total: number;
  /** Quantas pararam em cada etapa hoje. */
  byStage: Record<Stage, number>;
  approved: number;
  /** De 0 a 1; nulo sem nenhuma indicação. */
  conversion: number | null;
  approvedCents: number;
  receivedCents: number;
  ranking: RankingRow[];
}

export function referralReport(rows: readonly ReportSource[], from: Day, to: Day): ReferralReport {
  const doPeriodo = rows.filter((r) => r.day >= from && r.day <= to);
  const byStage = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  const quem = new Map<string, RankingRow>();
  for (const r of doPeriodo) {
    byStage[r.stage]++;
    // O mesmo nome livre, escrito com outra caixa ou espaço sobrando, é a mesma pessoa.
    const chave = r.referrerId ?? `nome:${r.referrer.trim().replace(/\s+/g, ' ').toLowerCase()}`;
    const linha = quem.get(chave) ?? { referrerId: r.referrerId, referrer: r.referrer, total: 0, approved: 0, approvedCents: 0, receivedCents: 0, rewarded: 0, toThank: 0 };
    linha.total++;
    linha.approved += r.approved ? 1 : 0;
    linha.approvedCents += r.approvedCents;
    linha.receivedCents += r.receivedCents;
    linha.rewarded += r.stage === 'REWARDED' ? 1 : 0;
    linha.toThank += r.toThank ? 1 : 0;
    quem.set(chave, linha);
  }
  const approved = doPeriodo.filter((r) => r.approved).length;
  return {
    total: doPeriodo.length,
    byStage,
    approved,
    conversion: doPeriodo.length ? approved / doPeriodo.length : null,
    approvedCents: doPeriodo.reduce((s, r) => s + r.approvedCents, 0),
    receivedCents: doPeriodo.reduce((s, r) => s + r.receivedCents, 0),
    ranking: [...quem.values()].sort((a, b) => b.total - a.total || b.approved - a.approved || a.referrer.localeCompare(b.referrer, 'pt-BR')),
  };
}
