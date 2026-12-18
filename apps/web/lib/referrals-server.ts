import 'server-only';

import { getTenantClient, prisma, type Prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { capabilityBlocked, canWriteTenant, writeBlocked } from './access';
import { referralsEnabled } from './feature-flags';
import { currentAccess } from './guard';
import { toCents } from './financeiro/money';
import type { Day } from './financeiro/dates';
import { displayName } from './patient-name';
import { furthest, isReferralToken, isRewardType, isStage, NO_FACTS, reached, STAGES, stageFrom, type ReferralFacts, type RewardType, type Stage } from './referrals';
import { capabilityToken } from './tokens';
import { clinicDayOf, instantTimeBR } from './tz';

/** Controle de indicação com banco: quem indicou, a etapa pelos fatos e o link. Regras puras em `referrals.ts`. */

export interface ReferralContext {
  tenantId: string;
  userId: string;
  db: TenantPrismaClient;
}

export async function referralGate(write = true): Promise<{ ok: true; ctx: ReferralContext } | { ok: false; message: string }> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Entre de novo.' };
  const { tenantId, userId } = acesso;
  if (!(await referralsEnabled(tenantId))) return { ok: false, message: 'Função ainda não liberada para esta clínica.' };
  const bloqueio = (write ? await writeBlocked(tenantId) : null) ?? (await capabilityBlocked(tenantId, 'pacientes'));
  if (bloqueio) return { ok: false, message: bloqueio };
  return { ok: true, ctx: { tenantId, userId, db: getTenantClient(tenantId) } };
}

// ─── Ler ─────────────────────────────────────────────────────────────────────

export interface ReferralView {
  id: string;
  referrerId: string | null;
  referrer: string;
  /** Nulo enquanto a pessoa é só um lead. */
  patientId: string | null;
  leadId: string | null;
  person: string;
  controlNumber: number | null;
  viaLink: boolean;
  stage: Stage;
  /** Desde quando está na etapa. */
  since: Day;
  day: Day;
  approved: boolean;
  /** Nulos para quem não vê o financeiro. */
  approvedCents: number | null;
  receivedCents: number | null;
  thankedOn: Day | null;
  reward: { type: RewardType; amountCents: number | null; note: string | null; day: Day } | null;
}

/** "Hora de parede em UTC", para comparar um instante com o começo de um horário da agenda. */
const parede = (d: Date) => new Date(`${clinicDayOf(d)}T${instantTimeBR(d)}:00.000Z`);

interface Money {
  approvedCents: number;
  receivedCents: number;
}

async function factsOf(db: TenantPrismaClient, patientIds: string[]): Promise<Map<string, ReferralFacts & Money>> {
  const out = new Map<string, ReferralFacts & Money>();
  if (!patientIds.length) return out;
  const de = { patientId: { in: patientIds } };
  const [horarios, vindas, aprovados, pagos] = await Promise.all([
    db.appointment.groupBy({ by: ['patientId'], where: de, _count: { _all: true } }),
    db.appointment.groupBy({ by: ['patientId'], where: { ...de, status: 'ATTENDED' }, _max: { startTime: true } }),
    db.quote.groupBy({ by: ['patientId'], where: { ...de, status: 'ACCEPTED' }, _min: { acceptedAt: true }, _sum: { total: true } }),
    db.payment.groupBy({ by: ['patientId'], where: { ...de, amount: { gt: 0 } }, _sum: { amount: true } }),
  ]);
  const pega = (id: string) => {
    const f = out.get(id) ?? { ...NO_FACTS, approvedCents: 0, receivedCents: 0 };
    out.set(id, f);
    return f;
  };
  for (const h of horarios) pega(h.patientId).scheduled = true;
  for (const q of aprovados) Object.assign(pega(q.patientId), { approved: true, approvedCents: toCents(q._sum.total) });
  for (const p of pagos) Object.assign(pega(p.patientId), { paid: true, receivedCents: toCents(p._sum.amount) });
  const aprovadoEm = new Map(aprovados.map((q) => [q.patientId, q._min.acceptedAt]));
  for (const v of vindas) {
    const f = pega(v.patientId);
    f.attended = true;
    const em = aprovadoEm.get(v.patientId);
    f.treated = f.approved && Boolean(v._max.startTime) && (!em || v._max.startTime! >= parede(em));
  }
  return out;
}

const include = {
  referrer: { select: { name: true, socialName: true } },
  patient: { select: { name: true, socialName: true, controlNumber: true } },
  lead: { select: { name: true } },
  reward: { select: { type: true, amount: true, note: true, createdAt: true } },
} satisfies Prisma.ReferralInclude;

/** Só o que está de pé: sem as canceladas, sem paciente ou lead excluído. */
const VALENDO: Prisma.ReferralWhereInput = { cancelledAt: null, OR: [{ patient: { deletedAt: null } }, { patientId: null, lead: { deletedAt: null } }] };

/**
 * As indicações, com a etapa de hoje. Se a pessoa andou desde a última vez, a
 * etapa nova fica guardada (menos na conta em só leitura, que não grava nada).
 */
export async function loadReferrals(tenantId: string, o: { where?: Prisma.ReferralWhereInput; showMoney: boolean; take?: number }): Promise<ReferralView[]> {
  const db = getTenantClient(tenantId);
  const rows = await db.referral.findMany({ where: { AND: [VALENDO, o.where ?? {}] }, orderBy: { createdAt: 'desc' }, take: o.take, include });
  const fatos = await factsOf(db, rows.flatMap((r) => (r.patientId ? [r.patientId] : [])));
  const agora = new Date();
  const andaram = new Map<Stage, string[]>();
  const views = rows.map((r): ReferralView => {
    const f = r.patientId ? fatos.get(r.patientId) : undefined;
    const gravada: Stage = isStage(r.stage) ? r.stage : 'RECEIVED';
    const stage = furthest(gravada, stageFrom(f ?? NO_FACTS));
    if (stage !== gravada) andaram.set(stage, [...(andaram.get(stage) ?? []), r.id]);
    return {
      id: r.id,
      referrerId: r.referrerId,
      referrer: r.referrer ? displayName(r.referrer) : (r.referrerName ?? 'Não informado'),
      patientId: r.patientId,
      leadId: r.leadId,
      person: r.patient ? displayName(r.patient) : (r.lead?.name ?? 'Sem nome'),
      controlNumber: r.patient?.controlNumber ?? null,
      viaLink: r.source === 'LINK',
      stage,
      since: clinicDayOf(stage === gravada ? r.stageAt : agora),
      day: clinicDayOf(r.createdAt),
      approved: Boolean(f?.approved) || (stage === 'APPROVED'),
      approvedCents: o.showMoney ? (f?.approvedCents ?? 0) : null,
      receivedCents: o.showMoney ? (f?.receivedCents ?? 0) : null,
      thankedOn: r.thankedAt ? clinicDayOf(r.thankedAt) : null,
      reward: r.reward && isRewardType(r.reward.type) ? { type: r.reward.type, amountCents: r.reward.amount === null ? null : toCents(r.reward.amount), note: r.reward.note, day: clinicDayOf(r.reward.createdAt) } : null,
    };
  });
  if (andaram.size && (await canWriteTenant(tenantId))) {
    await Promise.all(
      [...andaram].map(([stage, ids]) =>
        db.referral.updateMany({ where: { id: { in: ids }, stage: { in: STAGES.filter((s) => !reached(s, stage)) } }, data: { stage, stageAt: agora } }),
      ),
    ).catch((error) => console.error('[indicacao] guardar a etapa falhou', { tenantId, message: error instanceof Error ? error.message : 'erro desconhecido' }));
  }
  return views;
}

// ─── Link ────────────────────────────────────────────────────────────────────

/** A chave do link do paciente; na primeira vez, cria. */
export async function ensureReferralToken(db: TenantPrismaClient, patientId: string): Promise<string | null> {
  const p = await db.patient.findFirst({ where: { id: patientId, deletedAt: null }, select: { referralToken: true } });
  if (!p) return null;
  if (p.referralToken) return p.referralToken;
  // Dois cliques ao mesmo tempo: vale o que chegou primeiro.
  await db.patient.updateMany({ where: { id: patientId, referralToken: null }, data: { referralToken: capabilityToken() } });
  return (await db.patient.findFirst({ where: { id: patientId }, select: { referralToken: true } }))?.referralToken ?? null;
}

export interface LinkOwner {
  tenantId: string;
  slug: string;
  clinic: string;
  phone: string | null;
  address: string | null;
  settings: unknown;
  referrerId: string;
  /** Só o primeiro nome: a página é pública. */
  firstName: string;
}

/** De quem é o link. Nulo quando não existe, o paciente saiu ou a função está desligada. Não grava nada. */
export async function linkOwner(token: unknown): Promise<LinkOwner | null> {
  if (!isReferralToken(token)) return null;
  const p = await prisma.patient.findUnique({
    where: { referralToken: token },
    select: { id: true, tenantId: true, name: true, socialName: true, deletedAt: true, tenant: { select: { slug: true, name: true, phone: true, address: true, settings: true } } },
  });
  if (!p || p.deletedAt || !(await referralsEnabled(p.tenantId))) return null;
  return {
    tenantId: p.tenantId,
    slug: p.tenant.slug,
    clinic: p.tenant.name,
    phone: p.tenant.phone,
    address: p.tenant.address,
    settings: p.tenant.settings,
    referrerId: p.id,
    firstName: displayName(p).trim().split(/\s+/)[0] ?? '',
  };
}
