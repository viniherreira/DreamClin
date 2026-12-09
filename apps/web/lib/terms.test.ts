import { describe, expect, it } from 'vitest';
import { productPriceCents } from './products';
import {
  addMonths,
  discountLabel,
  discounted,
  MIN_TERM,
  parseTerm,
  periodTotalCents,
  planForTerm,
  termOf,
  TERMS,
} from './terms';

/** Os preços do plano Essencial, como estão na tabela `plans`. */
const ESSENCIAL = {
  monthlyPriceCents: 13_900,
  crmPackagePriceCents: 6_000,
  crmOnlyPriceCents: 11_900,
  crmSeatPriceCents: 3_900,
  crmIncludedSeats: 1,
};

describe('prazos do plano', () => {
  it('não vende plano mensal: o menor prazo é de 3 meses', () => {
    expect(TERMS.map((t) => t.months)).toEqual([3, 6, 12]);
    expect(MIN_TERM).toBe(3);
    expect(Math.min(...TERMS.map((t) => t.months))).toBe(3);
  });

  it('dá 5% em 6 meses e 15% em 12, e nada em 3', () => {
    expect(TERMS.map((t) => discountLabel(t))).toEqual(['', '5%', '15%']);
  });

  it('prazo desconhecido cai no mínimo', () => {
    expect(termOf(1).months).toBe(3);
    expect(termOf(null).months).toBe(3);
    expect(termOf(24).months).toBe(3);
    expect(termOf(12).months).toBe(12);
  });

  it('lê o prazo do endereço e recusa o que não está à venda', () => {
    expect(parseTerm('12')).toBe(12);
    expect(parseTerm(' 6 ')).toBe(6);
    expect(parseTerm(3)).toBe(3);
    expect(parseTerm('1')).toBeNull();
    expect(parseTerm('mensal')).toBeNull();
    expect(parseTerm(undefined)).toBeNull();
  });
});

describe('preço por mês com o desconto do prazo', () => {
  it('em 3 meses é o preço cheio', () => {
    expect(discounted(19_900, 3)).toBe(19_900);
    expect(planForTerm(ESSENCIAL, 3)).toEqual(ESSENCIAL);
  });

  it('arredonda para reais inteiros, a favor da clínica', () => {
    expect(discounted(13_900, 6)).toBe(13_200); // 132,05
    expect(discounted(13_900, 12)).toBe(11_800); // 118,15
    expect(discounted(3_900, 6)).toBe(3_700); // 37,05
    expect(discounted(3_900, 12)).toBe(3_300); // 33,15
  });

  it('o Completo Essencial sai por R$ 189 em 6 meses e R$ 169 em 12', () => {
    expect(productPriceCents(planForTerm(ESSENCIAL, 3), 'COMPLETO')).toBe(19_900);
    expect(productPriceCents(planForTerm(ESSENCIAL, 6), 'COMPLETO')).toBe(18_900);
    expect(productPriceCents(planForTerm(ESSENCIAL, 12), 'COMPLETO')).toBe(16_900);
  });

  it('não mexe no que não é preço', () => {
    expect(planForTerm(ESSENCIAL, 12).crmIncludedSeats).toBe(1);
  });

  it('o período cobra o valor por mês vezes os meses', () => {
    expect(periodTotalCents(19_900, 3)).toBe(59_700);
    expect(periodTotalCents(18_900, 6)).toBe(113_400);
    expect(periodTotalCents(16_900, 12)).toBe(202_800);
  });
});

describe('fim do período', () => {
  const dia = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it('soma os meses do prazo', () => {
    expect(addMonths(dia('2026-12-08'), 3)).toEqual(dia('2027-03-08'));
    expect(addMonths(dia('2026-12-08'), 6)).toEqual(dia('2027-06-08'));
    expect(addMonths(dia('2026-12-08'), 12)).toEqual(dia('2027-12-08'));
  });

  it('dia 30 ou 31 cai no último dia quando o mês é mais curto', () => {
    expect(addMonths(dia('2026-11-30'), 3)).toEqual(dia('2027-02-28'));
    expect(addMonths(dia('2026-08-31'), 3)).toEqual(dia('2026-11-30'));
    expect(addMonths(dia('2027-08-31'), 6)).toEqual(dia('2028-02-29'));
  });

  it('não altera a data de entrada', () => {
    const base = dia('2026-12-08');
    addMonths(base, 12);
    expect(base).toEqual(dia('2026-12-08'));
  });
});
