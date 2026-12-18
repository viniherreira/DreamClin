import { clinicDayOf, instantTimeBR } from './tz';

/**
 * Reenvio da confirmação para quem não respondeu: até três, cada um com a sua
 * hora. Puro e testado; quem lê o banco e manda é `confirmation-resend-server.ts`.
 */

export const MAX_RESENDS = 3;
/** AFTER: horas depois da mensagem que pediu a confirmação. BEFORE: horas antes da consulta. */
export type ResendWhen = 'AFTER' | 'BEFORE';
export interface ResendRule {
  when: ResendWhen;
  hours: number;
}

export const RESEND_LIMITS: Record<ResendWhen, { min: number; max: number }> = {
  AFTER: { min: 2, max: 168 },
  BEFORE: { min: 1, max: 72 },
};

export const DEFAULT_RESENDS: readonly ResendRule[] = [
  { when: 'AFTER', hours: 24 },
  { when: 'BEFORE', hours: 3 },
];

const HORA = 60 * 60 * 1000;
/** Ninguém recebe mensagem de madrugada: o que vence à noite espera as 8h. */
const ABRE = 8;
const FECHA = 20;
/** Passou mais que isto da hora, não vale mais. Evita rajada quando a clínica liga a função. */
export const RESEND_GRACE_MS = 2 * HORA;
/** Duas mensagens sobre a mesma consulta nunca saem coladas. */
export const RESEND_GAP_MS = 2 * HORA;
/** Faltando menos que isto, não adianta mais pedir a confirmação. */
const PERTO_DEMAIS_MS = 30 * 60 * 1000;

/** Regras vindas do banco (jsonb) ou da tela, conferidas. O que não presta fica de fora. */
export function readResendRules(raw: unknown): ResendRule[] {
  if (!Array.isArray(raw)) return [];
  const out: ResendRule[] = [];
  for (const r of raw) {
    const when = (r as { when?: unknown })?.when;
    const hours = (r as { hours?: unknown })?.hours;
    if ((when !== 'AFTER' && when !== 'BEFORE') || typeof hours !== 'number' || !Number.isInteger(hours)) continue;
    const { min, max } = RESEND_LIMITS[when];
    if (hours < min || hours > max || out.some((x) => x.when === when && x.hours === hours)) continue;
    out.push({ when, hours });
  }
  return out.slice(0, MAX_RESENDS);
}

/** O que está errado nas regras da tela, ou null. */
export function resendRulesProblem(rules: readonly ResendRule[]): string | null {
  if (rules.length > MAX_RESENDS) return `São no máximo ${MAX_RESENDS} reenvios.`;
  for (const r of rules) {
    const { min, max } = RESEND_LIMITS[r.when] ?? {};
    if (min === undefined || max === undefined) return 'Escolha quando cada reenvio sai.';
    if (!Number.isInteger(r.hours) || r.hours < min || r.hours > max) {
      return r.when === 'AFTER' ? `Depois da mensagem: use de ${min} a ${max} horas.` : `Antes da consulta: use de ${min} a ${max} horas.`;
    }
  }
  if (new Set(rules.map((r) => `${r.when}${r.hours}`)).size !== rules.length) return 'Dois reenvios estão na mesma hora. Mude um deles.';
  return null;
}

const horas = (n: number) => `${n} ${n === 1 ? 'hora' : 'horas'}`;
export const resendRuleText = (r: ResendRule) => (r.when === 'AFTER' ? `${horas(r.hours)} depois da mensagem` : `${horas(r.hours)} antes da consulta`);

/** Quantos minutos o relógio da clínica está atrás do UTC neste instante. */
function atraso(d: Date): number {
  return Math.round((Date.parse(`${clinicDayOf(d)}T${instantTimeBR(d)}:00.000Z`) - Math.floor(d.getTime() / 60_000) * 60_000) / 60_000);
}

/** A consulta é "hora de parede em UTC". Aqui vira o momento real em que ela acontece. */
export function wallToInstant(wall: Date): Date {
  const chute = new Date(wall.getTime() - atraso(wall) * 60_000);
  return new Date(wall.getTime() - atraso(chute) * 60_000);
}

/** Empurra para as 8h o que cairia à noite. */
export function daytime(d: Date): Date {
  const dia = clinicDayOf(d);
  const hora = Number(instantTimeBR(d).slice(0, 2));
  if (hora >= ABRE && hora < FECHA) return d;
  const base = Date.parse(`${dia}T00:00:00.000Z`) + (hora >= FECHA ? 24 * HORA : 0);
  return wallToInstant(new Date(base + ABRE * HORA));
}

export interface ResendState {
  /** Hora de parede, como no banco. */
  startTime: Date;
  /** Quando saiu a mensagem que pediu a confirmação deste horário. */
  askedAt: Date;
  /** A última mensagem sobre esta consulta, reenvio ou não. */
  lastSentAt: Date;
  /** Os reenvios que já saíram para este horário (posição na lista de regras). */
  done: readonly number[];
}

/** O reenvio que vence agora, ou null. Só um por vez. */
export function dueResend(rules: readonly ResendRule[], s: ResendState, now: Date): number | null {
  const consulta = wallToInstant(s.startTime).getTime();
  if (now.getTime() > consulta - PERTO_DEMAIS_MS) return null;
  if (now.getTime() - s.lastSentAt.getTime() < RESEND_GAP_MS) return null;
  if (daytime(now).getTime() !== now.getTime()) return null;
  for (const [i, r] of rules.entries()) {
    if (s.done.includes(i)) continue;
    const pedido = r.when === 'AFTER' ? s.askedAt.getTime() + r.hours * HORA : consulta - r.hours * HORA;
    // A mensagem saiu depois da hora deste reenvio: ela já fez o papel dele.
    if (pedido <= s.askedAt.getTime()) continue;
    const hora = daytime(new Date(pedido)).getTime();
    if (now.getTime() >= hora && now.getTime() < hora + RESEND_GRACE_MS) return i;
  }
  return null;
}
