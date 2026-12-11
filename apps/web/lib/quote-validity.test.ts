import { describe, expect, it } from 'vitest';
import { quoteStillValid, quoteValidSince } from './quote-validity';

describe('validade do orçamento', () => {
  const validoAte = new Date('2026-12-10'); // meia-noite UTC, como o formulário grava

  it('vale o dia inteiro do "Válido até" na clínica', () => {
    expect(quoteStillValid(validoAte, '2026-12-10')).toBe(true);
    expect(quoteStillValid(validoAte, '2026-12-09')).toBe(true);
  });

  it('vence no dia seguinte', () => {
    expect(quoteStillValid(validoAte, '2026-12-11')).toBe(false);
  });

  it('a consulta no banco usa a meia-noite UTC do dia da clínica', () => {
    expect(quoteValidSince('2026-12-10').getTime()).toBe(validoAte.getTime());
  });
});
