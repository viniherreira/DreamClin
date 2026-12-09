/**
 * Os prazos de plano à venda e o desconto de cada um. Puro: a vitrine, o
 * cadastro, a tela de Plano e a cobrança leem daqui.
 *
 * Não existe plano mensal: o prazo mínimo é de 3 meses, e a clínica paga o
 * período inteiro de uma vez. Os preços da tabela `plans` continuam sendo o
 * valor por mês sem desconto; o prazo só muda esse valor por mês (com o
 * desconto) e multiplica pelos meses na hora de cobrar.
 *
 * Mudar um desconto ou acrescentar um prazo é mexer só na lista abaixo. O
 * Asaas cobra por ciclo, e só tem ciclos de 3, 6 e 12 meses acima do mensal:
 * um prazo de 24 meses pede outro jeito de cobrar (cobrança avulsa por período).
 */

export type TermMonths = 3 | 6 | 12;

/** Ciclos de assinatura do Asaas que usamos. */
export type AsaasCycle = 'QUARTERLY' | 'SEMIANNUALLY' | 'YEARLY';

export interface Term {
  months: TermMonths;
  /** Desconto sobre o valor por mês, em centésimos de porcento (500 = 5%). */
  discountBps: number;
  /** "Trimestral", para a fatura e o resumo. */
  name: string;
  cycle: AsaasCycle;
}

/** Do menor para o maior: a ordem da vitrine. */
export const TERMS: readonly Term[] = [
  { months: 3, discountBps: 0, name: 'Trimestral', cycle: 'QUARTERLY' },
  { months: 6, discountBps: 500, name: 'Semestral', cycle: 'SEMIANNUALLY' },
  { months: 12, discountBps: 1500, name: 'Anual', cycle: 'YEARLY' },
];

/** O prazo mínimo: vale quando ninguém escolheu outro. */
export const MIN_TERM: TermMonths = 3;

/** O prazo que a vitrine abre mostrando: o de menor valor por mês. */
export const SHOWCASE_TERM: TermMonths = 12;

/** O prazo com esses meses; número fora da lista cai no mínimo. */
export function termOf(months: number | null | undefined): Term {
  return TERMS.find((t) => t.months === months) ?? TERMS[0]!;
}

/** Lê o prazo de um endereço (`?prazo=12`) ou de um formulário. */
export function parseTerm(value: unknown): TermMonths | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  return TERMS.find((t) => t.months === n)?.months ?? null;
}

/** "5%", "15%"; vazio sem desconto. */
export function discountLabel(term: Term): string {
  if (term.discountBps <= 0) return '';
  const pct = term.discountBps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toLocaleString('pt-BR')}%`;
}

/**
 * Um preço por mês com o desconto do prazo, em reais inteiros (arredonda a
 * favor da clínica). Inteiro porque é o número que vai na vitrine, e a soma das
 * partes (agenda + CRM + usuário a mais) tem de bater com o total cobrado.
 */
export function discounted(cents: number, months: number): number {
  const { discountBps } = termOf(months);
  if (discountBps <= 0 || cents <= 0) return cents;
  return Math.floor((cents * (10_000 - discountBps)) / 1_000_000) * 100;
}

/** Os campos de preço de um plano, como a tabela `plans` guarda. */
export interface TermPrices {
  monthlyPriceCents: number;
  crmPackagePriceCents: number;
  crmOnlyPriceCents: number;
  crmSeatPriceCents: number;
}

/**
 * O plano com os preços por mês do prazo escolhido. Todas as contas que já
 * existem (produto, pacote do CRM, usuário a mais) seguem valendo em cima
 * dele, e devolvem o valor por mês daquele prazo.
 */
export function planForTerm<P extends TermPrices>(plan: P, months: number): P {
  return {
    ...plan,
    monthlyPriceCents: discounted(plan.monthlyPriceCents, months),
    crmPackagePriceCents: discounted(plan.crmPackagePriceCents, months),
    crmOnlyPriceCents: discounted(plan.crmOnlyPriceCents, months),
    crmSeatPriceCents: discounted(plan.crmSeatPriceCents, months),
  };
}

/** O que a clínica paga de uma vez pelo período: o valor por mês vezes os meses. */
export function periodTotalCents(monthlyCents: number, months: number): number {
  return monthlyCents * termOf(months).months;
}

/** "3 meses", "12 meses". */
export const termLabel = (months: number) => `${termOf(months).months} meses`;

/**
 * A mesma data, `months` meses depois (UTC). Dia 31 num mês de 30 cai no último
 * dia do mês, em vez de escorregar para o mês seguinte.
 */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return d;
}
