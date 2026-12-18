import 'server-only';

import { Prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { dateToDay, dayToDate, type Day } from './financeiro/dates';
import { fromCents, toCents } from './financeiro/money';
import {
  addUse,
  EMPTY_USAGE,
  packageAlert,
  packageExpiry,
  packageFree,
  packageState,
  readAestheticRules,
  sessionPriceCents,
  validOn,
  type PackageAlert,
  type PackageState,
  type PackageUsage,
} from './packages';
import { clinicToday } from './tz';

/**
 * Pacotes de sessões no banco. Este arquivo não importa o financeiro nem a
 * agenda, para que os dois possam usá-lo sem dar a volta. Toda consulta diz a
 * clínica, porque ele também roda no link público do orçamento.
 */

type Db = Prisma.TransactionClient | TenantPrismaClient | Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];
const raw = (db: Db) => db as Prisma.TransactionClient;

export interface LoadedPackage {
  id: string;
  patientId: string;
  quoteId: string;
  quoteItemId: string;
  procedureId: string | null;
  name: string;
  sessions: number;
  sessionPriceCents: number;
  intervalDays: number | null;
  boughtOn: Day;
  expiresOn: Day | null;
  missConsumes: boolean;
  cancelled: boolean;
  usage: PackageUsage;
  state: PackageState;
  /** A última sessão feita, ou a compra. */
  last: Day;
  lastSession: Day | null;
}

/** Os pacotes de um paciente (ou da clínica inteira), já com o uso contado. */
export async function loadPackages(db: Db, tenantId: string, opts: { patientId?: string; exceptAppointmentId?: string | null; includeCancelled?: boolean } = {}): Promise<LoadedPackage[]> {
  const pacotes = await raw(db).patientPackage.findMany({
    where: { tenantId, ...(opts.patientId ? { patientId: opts.patientId } : {}), ...(opts.includeCancelled ? {} : { cancelledAt: null }) },
    orderBy: [{ boughtOn: 'asc' }, { createdAt: 'asc' }],
    include: { adjusts: { where: { tenantId }, select: { quantity: true, doneOn: true } } },
  });
  if (!pacotes.length) return [];
  const itens = await raw(db).appointmentItem.findMany({
    where: { tenantId, quoteItemId: { in: pacotes.map((p) => p.quoteItemId) }, ...(opts.exceptAppointmentId ? { appointmentId: { not: opts.exceptAppointmentId } } : {}) },
    select: { quoteItemId: true, quantity: true, appointment: { select: { status: true, startTime: true } } },
  });
  const hoje = clinicToday();
  return pacotes.map((p) => {
    let usage: PackageUsage = EMPTY_USAGE;
    let ultima: Day | null = null;
    const marca = (d: Day) => {
      if (!ultima || d > ultima) ultima = d;
    };
    for (const i of itens) {
      if (i.quoteItemId !== p.quoteItemId) continue;
      usage = addUse(usage, i.appointment.status, i.quantity, p.missConsumes);
      if (i.appointment.status === 'ATTENDED') marca(dateToDay(i.appointment.startTime));
    }
    for (const a of p.adjusts) {
      usage = { ...usage, manual: usage.manual + a.quantity };
      marca(dateToDay(a.doneOn));
    }
    const boughtOn = dateToDay(p.boughtOn);
    const expiresOn = p.expiresOn ? dateToDay(p.expiresOn) : null;
    const lastSession = ultima as Day | null;
    return {
      id: p.id,
      patientId: p.patientId,
      quoteId: p.quoteId,
      quoteItemId: p.quoteItemId,
      procedureId: p.procedureId,
      name: p.name,
      sessions: p.sessions,
      sessionPriceCents: toCents(p.sessionPrice),
      intervalDays: p.intervalDays,
      boughtOn,
      expiresOn,
      missConsumes: p.missConsumes,
      cancelled: Boolean(p.cancelledAt),
      usage,
      state: packageState({ sessions: p.sessions, expiresOn, cancelled: Boolean(p.cancelledAt) }, usage, hoje),
      last: lastSession && lastSession > boughtOn ? lastSession : boughtOn,
      lastSession,
    };
  });
}

/**
 * Trava os pacotes do paciente até o fim da transação: dois agendamentos ao
 * mesmo tempo não usam a mesma última sessão.
 */
export async function lockPackagesTx(tx: Db, tenantId: string, patientId: string): Promise<void> {
  await raw(tx).$executeRaw(Prisma.sql`SELECT 1 FROM "patient_packages" WHERE "tenantId" = ${tenantId} AND "patientId" = ${patientId} FOR UPDATE`);
}

/**
 * O pacote que cobre cada procedimento no dia do atendimento: o que vence
 * primeiro entre os que têm sessão livre. Fica de fora o pacote vencido e o
 * atendimento de antes da compra.
 */
export function coveringPackage(packages: readonly LoadedPackage[], procedureId: string, day: Day, quantity: number, taken: ReadonlyMap<string, number> = new Map()): LoadedPackage | null {
  const servem = packages.filter(
    (p) => !p.cancelled && p.procedureId === procedureId && day >= p.boughtOn && validOn(p.expiresOn, day) && packageFree(p.sessions, p.usage) - (taken.get(p.quoteItemId) ?? 0) >= quantity,
  );
  servem.sort((a, b) => (a.expiresOn ?? '9999-12-31').localeCompare(b.expiresOn ?? '9999-12-31'));
  return servem[0] ?? null;
}

/**
 * Orçamento aprovado: cada item vendido como pacote vira um pacote do paciente.
 * Chamar de novo não cria outro; reaprovar depois de reabrir volta a valer.
 */
export async function createPackagesTx(tx: Db, tenantId: string, quoteId: string): Promise<number> {
  const db = raw(tx);
  const q = await db.quote.findFirst({
    where: { id: quoteId, tenantId, status: 'ACCEPTED' },
    select: { patientId: true, items: { where: { packageSessions: { gt: 1 } }, select: { id: true, procedureId: true, name: true, quantity: true, total: true, packageSessions: true, packageValidityMonths: true, packageIntervalDays: true } } },
  });
  if (!q?.items.length) return 0;
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const { missConsumes } = readAestheticRules(t?.settings);
  const hoje = clinicToday();
  for (const i of q.items) {
    const sessions = i.packageSessions! * i.quantity;
    const validade = packageExpiry(hoje, i.packageValidityMonths);
    const dados = {
      patientId: q.patientId,
      quoteId,
      procedureId: i.procedureId,
      name: i.name,
      sessions,
      sessionPrice: fromCents(sessionPriceCents(toCents(i.total), sessions)),
      intervalDays: i.packageIntervalDays,
      boughtOn: dayToDate(hoje),
      expiresOn: validade ? dayToDate(validade) : null,
      missConsumes,
      cancelledAt: null,
    };
    await db.patientPackage.upsert({ where: { quoteItemId: i.id, tenantId }, create: { tenantId, quoteItemId: i.id, ...dados }, update: dados });
  }
  return q.items.length;
}

/** Reabrir ou excluir o orçamento: recusa se o pacote já foi usado ou tem sessão marcada. */
export async function packageBlocksQuoteChange(tx: Db, tenantId: string, quoteId: string): Promise<string | null> {
  const db = raw(tx);
  const p = await db.patientPackage.findMany({ where: { tenantId, quoteId, cancelledAt: null }, select: { quoteItemId: true, name: true, _count: { select: { adjusts: true } } } });
  if (!p.length) return null;
  const naAgenda = await db.appointmentItem.findFirst({ where: { tenantId, quoteItemId: { in: p.map((x) => x.quoteItemId) }, appointment: { status: { not: 'CANCELLED' } } }, select: { name: true } });
  if (!naAgenda && p.every((x) => x._count.adjusts === 0)) return null;
  return 'Este orçamento virou um pacote que já tem sessão feita ou marcada. Cancele as sessões marcadas, ou faça um orçamento novo.';
}

export async function cancelPackagesTx(tx: Db, tenantId: string, quoteId: string): Promise<void> {
  await raw(tx).patientPackage.updateMany({ where: { tenantId, quoteId, cancelledAt: null }, data: { cancelledAt: new Date() } });
}

/** O aviso de cada paciente para o Retorno: o mais urgente entre os pacotes dele. */
export async function packageAlertsByPatient(db: Db, tenantId: string, settings: unknown, today: Day): Promise<Map<string, PackageAlert>> {
  const { idleDays } = readAestheticRules(settings);
  const peso = { EXPIRING: 0, IDLE: 1, EXPIRED: 2 } as const;
  const out = new Map<string, PackageAlert>();
  for (const p of await loadPackages(db, tenantId)) {
    const a = packageAlert(p, p.usage, today, idleDays);
    const atual = out.get(p.patientId);
    if (a && (!atual || peso[a.kind] < peso[atual.kind])) out.set(p.patientId, a);
  }
  return out;
}
