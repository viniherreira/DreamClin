/**
 * Validade do orçamento. O "Válido até" é gravado como meia-noite UTC do dia
 * escolhido; o orçamento vale o dia inteiro na clínica, então a conta é por
 * dia (AAAA-MM-DD) e não por instante. Testado em `quote-validity.test.ts`.
 */

import { dateToDay, dayToDate, type Day } from './financeiro/dates';

/** O orçamento ainda vale neste dia da clínica? */
export function quoteStillValid(validUntil: Date, today: Day): boolean {
  return dateToDay(validUntil) >= today;
}

/** Para a consulta no banco: vale quem tem `validUntil >= isto`. */
export function quoteValidSince(today: Day): Date {
  return dayToDate(today);
}
