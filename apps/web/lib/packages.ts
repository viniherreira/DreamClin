import { addDays, addMonths, dayBR, daysBetween, type Day } from './financeiro/dates';

/**
 * Pacotes de sessões ("Laser, 10 sessões"). Puro: a ficha, o Retorno, o
 * financeiro e os testes leem daqui.
 *
 * O que foi feito nunca é um contador guardado. Conta-se o agendamento atendido
 * que aponta para o item do orçamento que virou pacote, mais o que a clínica
 * lançou à mão. Desfazer um atendimento devolve a sessão sem ninguém lembrar.
 */

export const MAX_PACKAGE_SESSIONS = 60;
export const MAX_PACKAGE_MONTHS = 60;
export const MAX_PACKAGE_INTERVAL = 365;

/** Dias antes do fim da validade em que o pacote com saldo vira aviso. */
export const PACKAGE_WARNING_DAYS = 30;
/** Por quanto tempo um pacote vencido com saldo continua no Retorno. */
export const PACKAGE_EXPIRED_VISIBLE_DAYS = 90;

export interface AestheticRules {
  /** Faltar gasta a sessão do pacote. A regra do dia da venda fica gravada no pacote. */
  missConsumes: boolean;
  /** Dias parado, com saldo e sem nada marcado, até entrar no Retorno. */
  idleDays: number;
}
export const DEFAULT_AESTHETIC_RULES: AestheticRules = { missConsumes: false, idleDays: 30 };

/** Lê `Tenant.settings.aesthetic`; o que não fizer sentido volta ao padrão. */
export function readAestheticRules(settings: unknown): AestheticRules {
  const r = (settings as { aesthetic?: Record<string, unknown> } | null)?.aesthetic ?? {};
  const dias = Number(r.idleDays);
  return {
    missConsumes: r.missConsumes === true,
    idleDays: Number.isInteger(dias) && dias >= 7 && dias <= 365 ? dias : DEFAULT_AESTHETIC_RULES.idleDays,
  };
}

export interface PackageTerms {
  sessions: number;
  months: number | null;
  intervalDays: number | null;
}

const inteiro = (v: unknown, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

/** Os dados de pacote que vieram da tela; nulo quando o item não é pacote. Uma sessão só não é pacote. */
export function readPackageTerms(v: { packageSessions?: unknown; packageValidityMonths?: unknown; packageIntervalDays?: unknown }): PackageTerms | null {
  const sessions = inteiro(v.packageSessions, MAX_PACKAGE_SESSIONS);
  if (!sessions || sessions < 2) return null;
  return { sessions, months: inteiro(v.packageValidityMonths, MAX_PACKAGE_MONTHS), intervalDays: inteiro(v.packageIntervalDays, MAX_PACKAGE_INTERVAL) };
}

export const packageName = (procedure: string, sessions: number): string => `${procedure}, ${sessions} sessões`.slice(0, 160);

export const packageExpiry = (boughtOn: Day, months: number | null): Day | null => (months ? addMonths(boughtOn, months) : null);

/** "10 sessões, validade de 12 meses, uma a cada 30 dias". */
export function packageTermsText(t: PackageTerms): string {
  return [
    `${t.sessions} sessões`,
    t.months ? `validade de ${t.months} ${t.months === 1 ? 'mês' : 'meses'}` : null,
    t.intervalDays ? `uma a cada ${t.intervalDays} ${t.intervalDays === 1 ? 'dia' : 'dias'}` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

export interface PackageUsage {
  /** Atendidas na agenda. */
  attended: number;
  /** Faltas que gastaram sessão (só quando a regra do pacote manda). */
  missed: number;
  /** Lançadas à mão. */
  manual: number;
  /** Marcadas e ainda não atendidas. */
  scheduled: number;
}
export const EMPTY_USAGE: PackageUsage = { attended: 0, missed: 0, manual: 0, scheduled: 0 };

export type AppointmentState = 'SCHEDULED' | 'CONFIRMED' | 'RESCHEDULED' | 'CANCELLED' | 'ATTENDED' | 'MISSED';

/** Soma um item de agendamento no uso do pacote, pela situação dele. */
export function addUse(u: PackageUsage, status: AppointmentState, quantity: number, missConsumes: boolean): PackageUsage {
  if (status === 'ATTENDED') return { ...u, attended: u.attended + quantity };
  if (status === 'MISSED') return missConsumes ? { ...u, missed: u.missed + quantity } : u;
  if (status === 'CANCELLED') return u;
  return { ...u, scheduled: u.scheduled + quantity };
}

export const packageDone = (u: PackageUsage): number => u.attended + u.missed + u.manual;
/** O que o paciente ainda tem para fazer. */
export const packageRemaining = (sessions: number, u: PackageUsage): number => Math.max(0, sessions - packageDone(u));
/** O que ainda dá para marcar: tira também o que já está na agenda. */
export const packageFree = (sessions: number, u: PackageUsage): number => Math.max(0, sessions - packageDone(u) - u.scheduled);

export type PackageState = 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'DONE' | 'CANCELLED';
export const PACKAGE_STATE_LABEL: Record<PackageState, string> = {
  ACTIVE: 'Em andamento',
  EXPIRING: 'Vence em breve',
  EXPIRED: 'Vencido com saldo',
  DONE: 'Concluído',
  CANCELLED: 'Cancelado',
};

export function packageState(p: { sessions: number; expiresOn: Day | null; cancelled: boolean }, u: PackageUsage, today: Day): PackageState {
  if (p.cancelled) return 'CANCELLED';
  if (packageRemaining(p.sessions, u) === 0) return 'DONE';
  if (!p.expiresOn) return 'ACTIVE';
  const dias = daysBetween(today, p.expiresOn);
  return dias < 0 ? 'EXPIRED' : dias <= PACKAGE_WARNING_DAYS ? 'EXPIRING' : 'ACTIVE';
}

/** Vale até o fim do dia da validade. `day` é o dia do atendimento, não o de hoje. */
export const validOn = (expiresOn: Day | null, day: Day): boolean => !expiresOn || day <= expiresOn;

/** Quando sugerir a próxima sessão: a última mais o intervalo, nunca no passado. */
export function nextSessionDay(last: Day | null, intervalDays: number | null, today: Day): Day | null {
  if (!last || !intervalDays) return null;
  const d = addDays(last, intervalDays);
  return d < today ? today : d;
}

const sessoes = (n: number) => `${n} ${n === 1 ? 'sessão' : 'sessões'}`;

export interface PackageAlert {
  kind: 'EXPIRING' | 'EXPIRED' | 'IDLE';
  text: string;
}

/**
 * O motivo do pacote no Retorno, ou nulo. Quem já tem sessão marcada não entra:
 * o paciente está vindo. `last` é a última sessão (ou a compra, se nenhuma).
 */
export function packageAlert(
  p: { name: string; sessions: number; expiresOn: Day | null; cancelled: boolean; intervalDays: number | null; last: Day },
  u: PackageUsage,
  today: Day,
  idleDays: number,
): PackageAlert | null {
  const estado = packageState(p, u, today);
  if (estado === 'DONE' || estado === 'CANCELLED' || u.scheduled > 0) return null;
  const saldo = sessoes(packageRemaining(p.sessions, u));
  if (estado === 'EXPIRED') {
    return daysBetween(p.expiresOn!, today) > PACKAGE_EXPIRED_VISIBLE_DAYS ? null : { kind: 'EXPIRED', text: `${p.name} venceu em ${dayBR(p.expiresOn!)} com ${saldo} por fazer.` };
  }
  if (estado === 'EXPIRING') return { kind: 'EXPIRING', text: `${p.name} vence em ${dayBR(p.expiresOn!)} e ainda tem ${saldo}.` };
  // O intervalo do próprio tratamento manda quando é maior: laser a cada 45 dias não está parado no 31º.
  const parado = daysBetween(p.last, today);
  return parado > Math.max(idleDays, p.intervalDays ?? 0) ? { kind: 'IDLE', text: `Tem ${saldo} de ${p.name} e está há ${parado} dias sem marcar.` } : null;
}

/** O preço de uma sessão, para a produção do dia. A sobra dos centavos fica na diferença do pacote. */
export const sessionPriceCents = (totalCents: number, sessions: number): number => (sessions > 0 ? Math.round(totalCents / sessions) : 0);

/** A linha do pacote embaixo do item do orçamento (tela, link do paciente e PDF); nulo no item comum. */
export function itemPackageText(i: { packageSessions: number | null; packageValidityMonths: number | null; packageIntervalDays: number | null }): string | null {
  return i.packageSessions ? `Pacote: ${packageTermsText({ sessions: i.packageSessions, months: i.packageValidityMonths, intervalDays: i.packageIntervalDays })}` : null;
}
