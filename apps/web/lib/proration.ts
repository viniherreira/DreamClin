/**
 * A diferença de uma mudança no meio de um período já pago. Puro: recebe as
 * datas e os valores, devolve centavos.
 *
 * O plano é pago por período (3, 6 ou 12 meses), de uma vez. Quem sobe de plano
 * ou põe mais gente no CRM antes do fim do período paga só a diferença,
 * proporcional ao tempo que falta; a renovação seguinte já sai no valor novo.
 * Descer de plano não devolve nada: o que foi pago fica valendo até o fim.
 */

const DAY_MS = 86_400_000;
/** Um mês médio, para ler de volta quantos meses tem um período pelas datas. */
const MONTH_MS = 30.4375 * DAY_MS;

/** O Asaas recusa cobrança abaixo disto; diferença menor que isso não é cobrada. */
export const MIN_DIFFERENCE_CENTS = 500;

/** Dias que a clínica tem para pagar a diferença antes de ela vencer. */
export const DIFFERENCE_DUE_DAYS = 3;

export interface RunningPeriod {
  start: Date;
  end: Date;
  /** Quantos meses o período tem (3, 6 ou 12; 1 para quem ainda vem do mensal). */
  months: number;
  /** O valor por mês que este período deixou pago. */
  paidMonthlyCents: number;
}

export interface PeriodState {
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  paidMonthlyCents: number | null;
  complimentary?: boolean;
}

/** Meses de um período, pelas datas. */
export function periodMonths(start: Date, end: Date): number {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / MONTH_MS));
}

/**
 * O período pago em curso, ou null quando não há um: cortesia, teste grátis,
 * nada pago ainda, ou o período já acabou. Sem período pago em curso não existe
 * diferença a cobrar; a mudança só acerta o valor da próxima cobrança.
 *
 * Um período pago que ainda não começou também conta: quem paga durante o teste
 * grátis tem o período contado do fim do teste. Subir de plano antes disso
 * cobra a diferença do período inteiro, senão o período sairia no plano novo
 * pelo preço do antigo.
 */
export function runningPeriod(sub: PeriodState | null, now: Date = new Date()): RunningPeriod | null {
  if (!sub || sub.complimentary) return null;
  if (sub.paidMonthlyCents === null) return null;
  if (sub.status === 'TRIALING') return null;
  const { currentPeriodStart: start, currentPeriodEnd: end } = sub;
  if (!(now.getTime() < end.getTime() && start.getTime() < end.getTime())) return null;
  return { start, end, months: periodMonths(start, end), paidMonthlyCents: sub.paidMonthlyCents };
}

/** Dias que faltam para o período acabar (arredonda para cima); antes de ele começar, o período inteiro. */
export function daysLeft(period: RunningPeriod, now: Date = new Date()): number {
  const desde = Math.max(now.getTime(), period.start.getTime());
  return Math.max(0, Math.ceil((period.end.getTime() - desde) / DAY_MS));
}

/**
 * Quanto falta pagar para o período em curso cobrir o valor por mês novo: a
 * diferença por mês, vezes os meses do período, na proporção do tempo que
 * falta. Zero quando o valor novo não passa do que já está pago.
 */
export function differenceCents(period: RunningPeriod, newMonthlyCents: number, now: Date = new Date()): number {
  if (newMonthlyCents <= period.paidMonthlyCents) return 0;
  const total = (newMonthlyCents - period.paidMonthlyCents) * period.months;
  const inteiro = period.end.getTime() - period.start.getTime();
  if (inteiro <= 0) return 0;
  const falta = Math.min(1, Math.max(0, (period.end.getTime() - now.getTime()) / inteiro));
  return Math.round(total * falta);
}

/** A diferença vale uma cobrança? Abaixo do mínimo do Asaas, a mudança sai sem custo. */
export const chargeable = (cents: number) => cents >= MIN_DIFFERENCE_CENTS;
