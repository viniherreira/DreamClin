/** Regras puras da rodada de lembretes (`lib/reminder-sweep.ts`). Testadas. */

/**
 * Roda `fn` em cada item, no máximo `limit` de cada vez, até o prazo. Devolve
 * quantos não começaram porque o prazo passou. Puro (testado).
 */
export async function runWithinBudget<T>(items: readonly T[], limit: number, deadline: number, fn: (item: T) => Promise<void>, now: () => number = Date.now): Promise<number> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && now() < deadline) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return items.length - next;
}

/**
 * O lembrete já enviado ainda vale? Não vale se a consulta foi remarcada
 * depois dele (o paciente precisa do aviso com o dia e a hora novos). Puro.
 */
export function reminderStillValid(lastReminderAt: Date | null, lastRescheduleAt: Date | null): boolean {
  if (!lastReminderAt) return false;
  return !lastRescheduleAt || lastReminderAt > lastRescheduleAt;
}
