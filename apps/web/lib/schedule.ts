/**
 * Working-hours helpers shared by the agenda grid (visual "expediente") and the
 * appointment validation. Times are plain "HH:mm" wall-clock strings; the grid
 * converts them to pixels the same way appointment blocks do.
 */

export interface DaySchedule {
  /** Start of the working day, "HH:mm". */
  start: string;
  /** End of the working day, "HH:mm". */
  end: string;
  /** Optional lunch break — both must be set to render/apply. */
  lunchStart?: string | null;
  lunchEnd?: string | null;
  /**
   * Os períodos de atendimento, quando o dia tem mais de uma pausa (duas
   * escalas no mesmo dia, plantão separado). Quando existe, vale no lugar de
   * início/fim/almoço, que ficam só como o contorno do dia.
   */
  periods?: { start: string; end: string }[] | null;
}

/** Index 0..6 = Sunday..Saturday (matches Date.getUTCDay). `null` = closed. */
export type WeekSchedule = (DaySchedule | null)[];

/** Minutes since midnight for a "HH:mm" string (returns null when malformed). */
export function timeToMin(hhmm: string | null | undefined): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Junta intervalos [início, fim) que se cruzam ou encostam, em ordem. */
export function mergeIntervals(list: readonly [number, number][]): [number, number][] {
  const ordenados = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of ordenados) {
    const ultimo = out[out.length - 1];
    if (ultimo && a <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Os períodos em que o profissional atende no dia, em minutos, em ordem e sem sobreposição. */
export function workingIntervals(day: DaySchedule | null | undefined): [number, number][] {
  if (!day) return [];
  if (day.periods?.length) {
    return mergeIntervals(
      day.periods.map((p) => [timeToMin(p.start) ?? 0, timeToMin(p.end) ?? 0] as [number, number]),
    );
  }
  const start = timeToMin(day.start);
  const end = timeToMin(day.end);
  if (start === null || end === null || end <= start) return [];
  const ls = timeToMin(day.lunchStart);
  const le = timeToMin(day.lunchEnd);
  if (ls !== null && le !== null && le > ls && ls > start && le < end) return [[start, ls], [le, end]];
  if (ls !== null && le !== null && le > ls) {
    // Almoço que encosta na borda: só corta o pedaço de dentro.
    return mergeIntervals([[start, Math.min(ls, end)], [Math.max(le, start), end]]);
  }
  return [[start, end]];
}

/** As pausas dentro do dia (almoço e intervalos entre períodos), em minutos. */
export function workingGaps(day: DaySchedule | null | undefined): [number, number][] {
  const p = workingIntervals(day);
  const out: [number, number][] = [];
  for (let i = 1; i < p.length; i++) out.push([p[i - 1][1], p[i][0]]);
  return out;
}

/**
 * Intervals *outside* the working day (before start, lunch, after end),
 * clamped to the visible grid window. Used to dim the agenda. Each item is
 * `[fromMin, toMin]` in minutes since midnight.
 */
export function nonWorkingIntervals(
  day: DaySchedule | null,
  gridStartMin: number,
  gridEndMin: number,
): [number, number][] {
  // Closed the whole day → dim everything.
  if (!day) return [[gridStartMin, gridEndMin]];

  const start = timeToMin(day.start);
  const end = timeToMin(day.end);
  if (start === null || end === null || end <= start) return [];

  const out: [number, number][] = [];
  const clampedStart = Math.max(gridStartMin, start);
  const clampedEnd = Math.min(gridEndMin, end);

  if (clampedStart > gridStartMin) out.push([gridStartMin, clampedStart]);
  if (clampedEnd < gridEndMin) out.push([clampedEnd, gridEndMin]);

  // Almoço e as pausas entre períodos.
  for (const [a, b] of workingGaps(day)) out.push([Math.max(gridStartMin, a), Math.min(gridEndMin, b)]);
  return out.filter(([a, b]) => b > a);
}

/**
 * Whether a [startMin, endMin) appointment falls fully inside the working day
 * (and outside lunch). Used to warn when scheduling off-hours. A `null` day is
 * always off-hours.
 */
export function isWithinWorkingHours(
  day: DaySchedule | null,
  startMin: number,
  endMin: number,
): boolean {
  if (!day) return false;
  const start = timeToMin(day.start);
  const end = timeToMin(day.end);
  if (start === null || end === null) return false;
  if (startMin < start || endMin > end) return false;
  // Precisa caber inteiro num período (não pode pegar o almoço nem a pausa entre escalas).
  return workingIntervals(day).some(([a, b]) => startMin >= a && endMin <= b);
}
