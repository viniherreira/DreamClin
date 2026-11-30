/** O banco guarda a hora de parede da clínica como se fosse UTC (ver `lib/tz.ts`). */
export function wallDate(date: string, time = '00:00'): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!d || !h) return null;
  const out = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +h[1], +h[2]));
  // 30 de fevereiro vira março: não vale.
  return out.toISOString().startsWith(date) ? out : null;
}
