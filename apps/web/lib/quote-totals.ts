/**
 * Totais do orçamento em centavos inteiros: a tela e o servidor fazem a mesma
 * conta, sem somar `0.1 + 0.2` em ponto flutuante. Puro e testado em
 * `quote-totals.test.ts`.
 */

import { centsToNumber, percentOf, toCents } from './financeiro/money';

export type QuoteDiscountType = 'PERCENT' | 'FIXED';

export interface QuoteTotalsItem {
  unitPrice: number;
  quantity: number;
  discountPercent: number;
}

export interface QuoteTotals {
  /** Total de cada item, em reais. */
  lines: number[];
  subtotal: number;
  discountAmount: number;
  total: number;
}

/** Item, subtotal, desconto geral e total, em reais com duas casas. */
export function computeQuoteTotals(items: QuoteTotalsItem[], discountType: QuoteDiscountType, discountValue: number): QuoteTotals {
  const linhas = items.map((it) => {
    const bruto = toCents(it.unitPrice) * Math.max(0, Math.trunc(it.quantity || 0));
    // O líquido arredonda meio centavo para cima, como a conta antiga.
    const pct = Math.min(100, Math.max(0, it.discountPercent || 0));
    return percentOf(bruto, 100 - pct);
  });
  const subtotal = linhas.reduce((s, n) => s + n, 0);
  const desconto = Math.min(subtotal, Math.max(0, discountType === 'PERCENT' ? percentOf(subtotal, discountValue || 0) : toCents(discountValue || 0)));
  return {
    lines: linhas.map(centsToNumber),
    subtotal: centsToNumber(subtotal),
    discountAmount: centsToNumber(desconto),
    total: centsToNumber(subtotal - desconto),
  };
}

/**
 * O desconto geral lido do formulário. Vem como número simples ("10" é 10%,
 * "150.5" é R$ 150,50), nunca como texto com máscara. Nulo se não for número.
 */
export function readDiscountValue(raw: FormDataEntryValue | null | undefined): number | null {
  const texto = typeof raw === 'string' ? raw.trim() : '';
  if (!texto) return 0;
  const n = Number(texto);
  return Number.isFinite(n) ? n : null;
}

/** Recusa desconto negativo, porcentagem acima de 100 e valor fixo acima do subtotal. */
export function quoteDiscountError(discountType: QuoteDiscountType, discountValue: number, subtotal: number): string | null {
  if (!Number.isFinite(discountValue) || discountValue < 0) return 'Confira o valor do desconto.';
  if (discountType === 'PERCENT' && discountValue > 100) return 'O desconto não pode passar de 100%.';
  if (discountType === 'FIXED' && toCents(discountValue) > toCents(subtotal)) return 'O desconto não pode ser maior que o subtotal do orçamento.';
  return null;
}
