import { describe, expect, it } from 'vitest';
import { reminderStillValid, runWithinBudget } from './reminder-rules';

describe('rodada de lembretes', () => {
  it('manda no máximo N ao mesmo tempo e todos saem dentro do prazo', async () => {
    let agora = 0;
    let max = 0;
    const feitos: number[] = [];
    const sobrou = await runWithinBudget([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 5, Infinity, async (n) => {
      agora++;
      max = Math.max(max, agora);
      await new Promise((r) => setTimeout(r, 1));
      feitos.push(n);
      agora--;
    });
    expect(sobrou).toBe(0);
    expect(max).toBe(5);
    expect(feitos.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('prazo acabou: para de começar novos e diz quantos ficaram', async () => {
    let relogio = 0;
    const feitos: number[] = [];
    const sobrou = await runWithinBudget(
      [1, 2, 3, 4, 5],
      1,
      3,
      async (n) => {
        feitos.push(n);
        relogio++;
      },
      () => relogio,
    );
    expect(feitos).toEqual([1, 2, 3]);
    expect(sobrou).toBe(2);
  });

  it('lista vazia não chama nada', async () => {
    expect(await runWithinBudget([], 5, Infinity, async () => undefined)).toBe(0);
  });

  it('lembrete de antes da remarcação não vale mais', () => {
    const lembrete = new Date('2027-03-01T12:00:00Z');
    expect(reminderStillValid(null, null)).toBe(false);
    expect(reminderStillValid(lembrete, null)).toBe(true);
    expect(reminderStillValid(lembrete, new Date('2027-03-01T11:00:00Z'))).toBe(true);
    expect(reminderStillValid(lembrete, new Date('2027-03-01T13:00:00Z'))).toBe(false);
  });
});
