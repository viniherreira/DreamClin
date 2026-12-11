/**
 * Status do WhatsApp de uma mensagem nossa: só para frente, porque os eventos da
 * Meta chegam fora de ordem (o "lida" antes do "entregue"). Puro; usado pelo CRM
 * e pelo histórico da agenda.
 */

const PROGRESS: Record<string, number> = { PENDING: 0, SENT: 1, DELIVERED: 2, READ: 3 };

export const MESSAGE_STATUSES = ['PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED'] as const;
export type MessageStatusName = (typeof MESSAGE_STATUSES)[number];

export function statusAdvances(current: string, next: string): boolean {
  const delivered = (PROGRESS[current] ?? 0) >= PROGRESS.DELIVERED;
  if (next === 'FAILED') return !delivered;
  return (PROGRESS[next] ?? 0) > (PROGRESS[current] ?? 0);
}

/** Os status atuais de onde `next` ainda é avanço (para um update atômico). */
export const statusesBefore = (next: string): MessageStatusName[] => MESSAGE_STATUSES.filter((s) => statusAdvances(s, next));
