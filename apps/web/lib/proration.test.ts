import { describe, expect, it } from 'vitest';
import { chargeable, daysLeft, differenceCents, periodMonths, runningPeriod, type PeriodState } from './proration';

const dia = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Um ano pago de 08/12/2026 a 08/12/2027, a R$ 169 por mês. */
const anual: PeriodState = {
  status: 'ACTIVE',
  currentPeriodStart: dia('2026-12-08'),
  currentPeriodEnd: dia('2027-12-08'),
  paidMonthlyCents: 16_900,
};

describe('período pago em curso', () => {
  it('lê os meses do período pelas datas', () => {
    expect(periodMonths(dia('2026-12-08'), dia('2027-03-08'))).toBe(3);
    expect(periodMonths(dia('2026-12-08'), dia('2027-06-08'))).toBe(6);
    expect(periodMonths(dia('2026-12-08'), dia('2027-12-08'))).toBe(12);
    expect(periodMonths(dia('2026-11-30'), dia('2027-02-28'))).toBe(3);
  });

  it('existe quando há período pago e a data de hoje está dentro dele', () => {
    const p = runningPeriod(anual, dia('2027-03-01'));
    expect(p).toEqual({ start: anual.currentPeriodStart, end: anual.currentPeriodEnd, months: 12, paidMonthlyCents: 16_900 });
  });

  it('não existe sem pagamento, no teste, na cortesia ou depois do fim', () => {
    expect(runningPeriod(null)).toBeNull();
    expect(runningPeriod({ ...anual, paidMonthlyCents: null }, dia('2027-03-01'))).toBeNull();
    expect(runningPeriod({ ...anual, status: 'TRIALING' }, dia('2027-03-01'))).toBeNull();
    expect(runningPeriod({ ...anual, complimentary: true }, dia('2027-03-01'))).toBeNull();
    expect(runningPeriod(anual, dia('2027-12-08'))).toBeNull();
  });

  it('pago durante o teste grátis: o período que ainda vai começar já conta, inteiro', () => {
    const p = runningPeriod(anual, dia('2026-12-01'))!;
    expect(p.months).toBe(12);
    expect(daysLeft(p, dia('2026-12-01'))).toBe(365);
    // Subir de plano antes de o período começar cobra a diferença do ano todo.
    expect(differenceCents(p, 30_500, dia('2026-12-01'))).toBe((30_500 - 16_900) * 12);
  });

  it('quem cancelou segue com o período pago até o fim', () => {
    expect(runningPeriod({ ...anual, status: 'CANCELLED' }, dia('2027-03-01'))?.months).toBe(12);
  });
});

describe('diferença de uma mudança no meio do período', () => {
  const periodo = runningPeriod(anual, dia('2026-12-08'))!;

  it('no primeiro dia, cobra a diferença do período inteiro', () => {
    // De R$ 169 para R$ 305 por mês: R$ 136 a mais, vezes 12.
    expect(differenceCents(periodo, 30_500, dia('2026-12-08'))).toBe(163_200);
  });

  it('na metade do período, cobra metade', () => {
    const meio = new Date((periodo.start.getTime() + periodo.end.getTime()) / 2);
    expect(differenceCents(periodo, 30_500, meio)).toBe(81_600);
  });

  it('é proporcional aos dias que faltam', () => {
    // Faltam 73 dos 365 dias: um quinto.
    expect(daysLeft(periodo, dia('2027-09-26'))).toBe(73);
    expect(differenceCents(periodo, 30_500, dia('2027-09-26'))).toBe(32_640);
  });

  it('descer de plano ou ficar no mesmo valor não cobra nem devolve nada', () => {
    expect(differenceCents(periodo, 16_900, dia('2027-01-01'))).toBe(0);
    expect(differenceCents(periodo, 11_800, dia('2027-01-01'))).toBe(0);
  });

  it('depois do fim, não sobra nada a cobrar', () => {
    expect(differenceCents(periodo, 30_500, dia('2027-12-09'))).toBe(0);
    expect(daysLeft(periodo, dia('2027-12-09'))).toBe(0);
  });

  it('um usuário a mais no trimestre: R$ 39 por mês, pelo que falta', () => {
    const tri = runningPeriod(
      { status: 'ACTIVE', currentPeriodStart: dia('2026-12-08'), currentPeriodEnd: dia('2027-03-08'), paidMonthlyCents: 19_900 },
      dia('2026-12-08'),
    )!;
    expect(differenceCents(tri, 23_800, dia('2026-12-08'))).toBe(11_700);
    // Faltando 30 dos 90: um terço.
    expect(differenceCents(tri, 23_800, dia('2027-02-06'))).toBe(3_900);
  });

  it('diferença abaixo de R$ 5 não vira cobrança', () => {
    expect(chargeable(499)).toBe(false);
    expect(chargeable(500)).toBe(true);
    expect(chargeable(0)).toBe(false);
  });
});
