import { addDays, daysBetween, type Day } from './financeiro/dates';

/**
 * Retornos por procedimento: a revisão ("Revisão da toxina", 15 dias depois) e
 * a hora de repetir ("Hora de reaplicar o preenchimento", 12 meses depois).
 * Puro: o cadastro, o Retorno, o lembrete do WhatsApp e os testes leem daqui.
 */

export const MAX_REVIEW_DAYS = 180;
export const MAX_REPEAT_DAYS = 1825;

/** A revisão aparece alguns dias antes, para dar tempo de marcar. */
export const REVIEW_LEAD_DAYS = 3;
/** Depois disso a revisão perdeu o sentido e o paciente sai desta lista. */
export const REVIEW_VISIBLE_DAYS = 45;

const INJETAVEL = /^(toxina|botox|preenchimento|preenchedor|bioestimulador|enzima|fio|skinbooster|acido|ácido|harmoniza)/i;
const FEMININAS = /(a|ão|agem|dade|ese|ise|ite)$/i;
const MASCULINAS = /(grama|oma|ema)$/i;

/** "a toxina", "o peeling", "os fios": o artigo sai do primeiro nome, e o resto do nome não muda. */
function withArticle(name: string): { article: 'a' | 'o' | 'as' | 'os'; text: string } {
  const n = name.trim();
  const primeira = n.split(/[\s,/(]+/)[0] ?? '';
  const plural = /[aeoãõ]s$/i.test(primeira) || /ões$/i.test(primeira);
  const base = plural ? primeira.replace(/ões$/i, 'ão').replace(/s$/i, '') : primeira;
  const feminina = FEMININAS.test(base) && !MASCULINAS.test(base);
  // Sigla fica como está (PRP, LED); nome comum começa em minúscula no meio da frase.
  const text = /^[A-ZÀ-Ý][a-zà-ÿ]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n;
  return { article: `${feminina ? 'a' : 'o'}${plural ? 's' : ''}` as 'a' | 'o' | 'as' | 'os', text };
}

export function reviewReason(procedure: string): string {
  const { article, text } = withArticle(procedure);
  return `Revisão d${article} ${text}`;
}

export function repeatReason(procedure: string): string {
  const { article, text } = withArticle(procedure);
  return `Hora de ${INJETAVEL.test(procedure.trim()) ? 'reaplicar' : 'repetir'} ${article} ${text}`;
}

export type ReturnKind = 'REVIEW' | 'REPEAT';
export const returnReason = (kind: ReturnKind, procedure: string): string => (kind === 'REVIEW' ? reviewReason(procedure) : repeatReason(procedure));

export const returnDue = (doneOn: Day, days: number): Day => addDays(doneOn, days);

/** A revisão está na hora? Uma visita depois do atendimento já valeu como revisão. */
export function reviewIsDue(doneOn: Day, days: number, lastVisit: Day, today: Day): boolean {
  if (lastVisit > doneOn) return false;
  const falta = daysBetween(today, returnDue(doneOn, days));
  return falta <= REVIEW_LEAD_DAYS && falta >= -REVIEW_VISIBLE_DAYS;
}

const inteiro = (v: unknown, max: number): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : NaN;
};

/** Lê "Revisão em X dias"; `undefined` quando o que veio não serve. */
export const readReviewDays = (v: unknown): number | null | undefined => {
  const n = inteiro(v, MAX_REVIEW_DAYS);
  return Number.isNaN(n) ? undefined : n;
};

/** O cadastro fala em meses ou dias; o banco guarda dias, como o Retorno sempre leu. */
export function readRepeat(value: unknown, unit: unknown): number | null | undefined {
  const n = inteiro(value, MAX_REPEAT_DAYS);
  if (n === null) return null;
  const dias = unit === 'DAYS' ? n : n * 30;
  return Number.isNaN(n) || dias > MAX_REPEAT_DAYS ? undefined : dias;
}

/** 180 dias volta para a tela como 6 meses; 45 continua em dias. */
export const splitRepeat = (days: number | null): { value: string; unit: 'MONTHS' | 'DAYS' } =>
  !days ? { value: '', unit: 'MONTHS' } : days % 30 === 0 ? { value: String(days / 30), unit: 'MONTHS' } : { value: String(days), unit: 'DAYS' };
