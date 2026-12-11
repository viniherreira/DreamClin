/**
 * Antecedência mínima do agendamento online, em minutos do dia escolhido.
 * Conta a diferença de dias entre hoje e a data: com 48 horas, às 15h de hoje
 * o primeiro horário possível é 15h de depois de amanhã. Negativo vira 0;
 * acima de um dia inteiro, nenhum horário da data passa. Puro e testado.
 */
export function notBeforeMinutes(now: { date: string; minutes: number }, date: string, minAdvanceHours: number): number {
  const dias = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${now.date}T00:00:00Z`)) / 86_400_000);
  return Math.max(0, now.minutes + Math.max(0, minAdvanceHours) * 60 - dias * 24 * 60);
}
