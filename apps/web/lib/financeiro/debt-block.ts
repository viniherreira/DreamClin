import type { Role } from '../permissions';

/**
 * Bloqueio por pendência ao agendar: o que conta como pendência e o que
 * acontece em cada caso. Puro e testado em `debt-block.test.ts`. A leitura do
 * banco fica em `fin/debt-block.ts`.
 */

export const BLOCK_LEVELS = ['OFF', 'WARN', 'RELEASE', 'BLOCK'] as const;
export type BlockLevel = (typeof BLOCK_LEVELS)[number];

export const BLOCK_LEVEL_LABEL: Record<BlockLevel, string> = {
  OFF: 'Não bloquear',
  WARN: 'Avisar e pedir confirmação',
  RELEASE: 'Pedir liberação do dono ou administrador',
  BLOCK: 'Bloquear',
};

export interface DebtBlockRules {
  /** Conta vencida há mais de N dias. */
  overdueLevel: BlockLevel;
  overdueDays: number;
  /** Tudo o que o paciente deve, vencido ou a vencer, acima deste valor. */
  balanceLevel: BlockLevel;
  balanceCents: number;
  /** Documento obrigatório sem assinatura. */
  documentLevel: BlockLevel;
  documentTemplateIds: string[];
  /** Cobra o documento também de quem tem orçamento aprovado e ainda não o recebeu. */
  documentOnQuote: boolean;
}

export const DEFAULT_DEBT_BLOCK: DebtBlockRules = {
  overdueLevel: 'OFF',
  overdueDays: 30,
  balanceLevel: 'OFF',
  balanceCents: 50_000,
  documentLevel: 'OFF',
  documentTemplateIds: [],
  documentOnQuote: false,
};

const level = (v: unknown): BlockLevel => ((BLOCK_LEVELS as readonly unknown[]).includes(v) ? (v as BlockLevel) : 'OFF');
const inteiro = (v: unknown, d: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : d);

/** Lê qualquer coisa que venha do JSON. O que não reconhece vira "não bloquear". */
export function cleanDebtBlock(raw: unknown): DebtBlockRules {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_DEBT_BLOCK;
  return {
    overdueLevel: level(r.overdueLevel),
    overdueDays: inteiro(r.overdueDays, d.overdueDays, 3650),
    balanceLevel: level(r.balanceLevel),
    balanceCents: inteiro(r.balanceCents, d.balanceCents, 100_000_000),
    documentLevel: level(r.documentLevel),
    documentTemplateIds: Array.isArray(r.documentTemplateIds)
      ? [...new Set(r.documentTemplateIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64))].slice(0, 20)
      : [],
    documentOnQuote: r.documentOnQuote === true,
  };
}

export const hasDebtRules = (r: DebtBlockRules): boolean =>
  r.overdueLevel !== 'OFF' || r.balanceLevel !== 'OFF' || (r.documentLevel !== 'OFF' && r.documentTemplateIds.length > 0);

export interface DebtFacts {
  /** Dias de atraso da conta vencida mais antiga; zero sem conta vencida. */
  overdueDays: number;
  overdueCents: number;
  /** Tudo em aberto, vencido ou não. */
  openCents: number;
  /** Nomes dos documentos obrigatórios sem assinatura. */
  unsigned: string[];
}

export interface Pendency {
  kind: 'OVERDUE' | 'BALANCE' | 'DOCUMENT';
  level: Exclude<BlockLevel, 'OFF'>;
  text: string;
}

const reais = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dias = (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'}`;

export function pendenciesOf(r: DebtBlockRules, f: DebtFacts): Pendency[] {
  const out: Pendency[] = [];
  if (r.overdueLevel !== 'OFF' && f.overdueDays > r.overdueDays) out.push({ kind: 'OVERDUE', level: r.overdueLevel, text: `Conta vencida há ${dias(f.overdueDays)} (${reais(f.overdueCents)})` });
  if (r.balanceLevel !== 'OFF' && f.openCents > r.balanceCents) out.push({ kind: 'BALANCE', level: r.balanceLevel, text: `Saldo devedor de ${reais(f.openCents)}` });
  if (r.documentLevel !== 'OFF') for (const nome of f.unsigned) out.push({ kind: 'DOCUMENT', level: r.documentLevel, text: `Falta assinar: ${nome}` });
  return out;
}

/** Com mais de uma pendência, vale a regra mais dura. */
export function strongestLevel(ps: readonly { level: BlockLevel }[]): BlockLevel {
  return ps.reduce<BlockLevel>((m, p) => (BLOCK_LEVELS.indexOf(p.level) > BLOCK_LEVELS.indexOf(m) ? p.level : m), 'OFF');
}

export type BookingNeed = 'NOTHING' | 'CONFIRM' | 'RELEASE' | 'BLOCKED';

/**
 * O que a pessoa precisa fazer para agendar. Dono e administrador são quem
 * libera: para eles, "pedir liberação" vira só a confirmação.
 */
export function bookingNeed(l: BlockLevel, role: Role): BookingNeed {
  if (l === 'OFF') return 'NOTHING';
  if (l === 'BLOCK') return 'BLOCKED';
  if (l === 'RELEASE' && role !== 'OWNER' && role !== 'ADMIN') return 'RELEASE';
  return 'CONFIRM';
}

/** No agendamento online não tem quem confirme nem libere: pedir liberação também para. */
export const stopsOnline = (l: BlockLevel): boolean => l === 'BLOCK' || l === 'RELEASE';

/** A frase da página pública. Nunca diz o motivo. */
export const ONLINE_BLOCK_MESSAGE = 'Entre em contato com a clínica para agendar.';

export interface DebtBadge {
  tone: 'green' | 'amber' | 'red';
  label: string;
}

export function debtBadge(f: Pick<DebtFacts, 'overdueDays' | 'openCents'>): DebtBadge {
  if (f.overdueDays > 0) return { tone: 'red', label: `Vencido há ${dias(f.overdueDays)}` };
  if (f.openCents > 0) return { tone: 'amber', label: 'Com saldo devedor' };
  return { tone: 'green', label: 'Em dia' };
}
