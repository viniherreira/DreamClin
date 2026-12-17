import 'server-only';

import { getTenantClient, Prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { capabilityBlocked, writeBlocked } from './access';
import { prostheticsEnabled } from './feature-flags';
import { dateToDay, dayToDate, type Day } from './financeiro/dates';
import { toCents } from './financeiro/money';
import { currentAccess } from './guard';
import { displayName } from './patient-name';
import { daysLate, effectiveStage, isStage, workName, type InstallAppointment, type Stage, type StageEntry } from './prosthetics';
import { hasFeature } from './segment';
import { segmentBlocked, tenantSegment } from './segment-server';
import { clinicDayOf, clinicToday, wallClockTime } from './tz';

/**
 * A porta da prótese com o laboratório. O pedido diz o que foi feito em qual
 * dente, então é dado de saúde: só passa quem vê o prontuário, na clínica de
 * odontologia, com a bandeira ligada.
 */
export interface ProstheticContext {
  tenantId: string;
  userId: string;
  db: TenantPrismaClient;
}

export async function prostheticGate(write = true): Promise<{ ok: true; ctx: ProstheticContext } | { ok: false; message: string }> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Entre de novo.' };
  const { tenantId, userId } = acesso;
  if (!(await prostheticsEnabled(tenantId))) return { ok: false, message: 'Função ainda não liberada para esta clínica.' };
  const bloqueio = (await segmentBlocked(tenantId, 'protese')) ?? (write ? await writeBlocked(tenantId) : null) ?? (await capabilityBlocked(tenantId, 'prontuario'));
  if (bloqueio) return { ok: false, message: bloqueio };
  return { ok: true, ctx: { tenantId, userId, db: getTenantClient(tenantId) } };
}

/** A clínica usa a prótese? (menu, aba da ficha, atalhos) */
export async function hasProsthetics(tenantId: string): Promise<boolean> {
  return hasFeature(await tenantSegment(tenantId), 'protese') && (await prostheticsEnabled(tenantId));
}

export interface OrderHistory extends StageEntry {
  note: string | null;
  /** Veio do agendamento, sem ninguém mexer no quadro. */
  auto?: boolean;
}

export interface OrderView {
  id: string;
  patientId: string;
  patient: string;
  controlNumber: number;
  professionalId: string;
  professional: string;
  labId: string | null;
  lab: string | null;
  teeth: number[];
  workType: string;
  workLabel: string | null;
  work: string;
  material: string | null;
  shade: string | null;
  dueOn: Day | null;
  notes: string | null;
  stage: Stage;
  /** Desde quando está nesta etapa. */
  since: Day;
  /** Dias de atraso no laboratório. */
  late: number;
  history: OrderHistory[];
  appointment: { id: string; day: Day; time: string } | null;
  /** Nulo também para quem não vê o financeiro. */
  costCents: number | null;
  payable: boolean;
  notifiedOn: Day | null;
  files: number;
  cancelled: boolean;
}

/** Quanto tempo o trabalho instalado continua no quadro. */
export const INSTALLED_DAYS = 90;

const include = {
  patient: { select: { name: true, socialName: true, controlNumber: true } },
  professional: { select: { name: true } },
  lab: { select: { name: true } },
  history: { orderBy: [{ createdAt: 'asc' as const }], select: { stage: true, onDay: true, dueOn: true, note: true } },
  _count: { select: { files: true } },
} satisfies Prisma.ProstheticOrderInclude;

/** Os pedidos da clínica (ou de um paciente), já com a etapa que o agendamento da instalação mudou. */
export async function loadOrders(db: TenantPrismaClient, o: { where?: Prisma.ProstheticOrderWhereInput; showCost: boolean; today?: Day; take?: number }): Promise<OrderView[]> {
  const today = o.today ?? clinicToday();
  const rows = await db.prostheticOrder.findMany({ where: o.where, orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: o.take, include });
  const ids = rows.flatMap((r) => (r.installAppointmentId ? [r.installAppointmentId] : []));
  const agendados = new Map((ids.length ? await db.appointment.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, startTime: true } }) : []).map((a) => [a.id, a]));
  const titulos = rows.flatMap((r) => (r.titleId ? [r.titleId] : []));
  const valem = new Set((titulos.length ? await db.financialTitle.findMany({ where: { id: { in: titulos }, status: { not: 'CANCELLED' } }, select: { id: true } }) : []).map((t) => t.id));

  return rows.map((r): OrderView => {
    const gravada = isStage(r.stage) ? r.stage : 'TO_SEND';
    const a = r.installAppointmentId ? agendados.get(r.installAppointmentId) : undefined;
    const appt: InstallAppointment | null = a ? { status: a.status, day: dateToDay(a.startTime) } : null;
    const stage = effectiveStage(gravada, appt);
    const history = r.history.filter((h) => isStage(h.stage)).map((h): OrderHistory => ({ stage: h.stage as Stage, onDay: dateToDay(h.onDay), dueOn: h.dueOn ? dateToDay(h.dueOn) : null, note: h.note }));
    if (stage === 'INSTALLED' && gravada !== 'INSTALLED' && appt) history.push({ stage, onDay: appt.day, dueOn: null, note: null, auto: true });
    const dueOn = r.dueOn ? dateToDay(r.dueOn) : null;
    return {
      id: r.id,
      patientId: r.patientId,
      patient: displayName(r.patient),
      controlNumber: r.patient.controlNumber,
      professionalId: r.professionalId,
      professional: r.professional.name,
      labId: r.labId,
      lab: r.lab?.name ?? null,
      teeth: r.teeth,
      workType: r.workType,
      workLabel: r.workLabel,
      work: workName(r.workType, r.workLabel),
      material: r.material,
      shade: r.shade,
      dueOn,
      notes: r.notes,
      stage,
      since: history.at(-1)?.onDay ?? dateToDay(r.createdAt),
      late: r.cancelledAt ? 0 : daysLate(stage, dueOn, today),
      history,
      appointment: a && stage === 'INSTALL_SCHEDULED' ? { id: a.id, day: dateToDay(a.startTime), time: wallClockTime(a.startTime) } : null,
      costCents: o.showCost && r.cost !== null ? toCents(r.cost) : null,
      payable: Boolean(r.titleId && valem.has(r.titleId)),
      notifiedOn: r.notifiedAt ? clinicDayOf(r.notifiedAt) : null,
      files: r._count.files,
      cancelled: Boolean(r.cancelledAt),
    };
  });
}

/**
 * Liga o agendamento da instalação ao pedido. Roda na janela de agendar (que não
 * pode falhar por causa disto) e no botão "Usar este horário". Só aceita pedido
 * do mesmo paciente que já voltou do laboratório.
 */
export async function linkInstallation(tenantId: string, userId: string | null, orderId: string, appointmentId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!(await hasProsthetics(tenantId))) return { ok: false, message: 'Função ainda não liberada para esta clínica.' };
  const db = getTenantClient(tenantId);
  const [pedido] = await loadOrders(db, { where: { id: orderId, cancelledAt: null }, showCost: false });
  if (!pedido) return { ok: false, message: 'Pedido não encontrado.' };
  if (pedido.stage !== 'RETURNED' && pedido.stage !== 'INSTALL_SCHEDULED') return { ok: false, message: 'A instalação é marcada depois que a prótese volta do laboratório.' };
  const a = await db.appointment.findFirst({ where: { id: appointmentId, patientId: pedido.patientId, status: { in: ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] } }, select: { id: true } });
  if (!a) return { ok: false, message: 'Este horário não serve: precisa ser do mesmo paciente e estar marcado.' };
  if (pedido.appointment?.id === a.id) return { ok: true };
  await db.$transaction([
    db.prostheticOrder.update({ where: { id: orderId }, data: { stage: 'INSTALL_SCHEDULED', installAppointmentId: a.id } }),
    db.prostheticStage.create({ data: { tenantId, orderId, stage: 'INSTALL_SCHEDULED', onDay: dayToDate(clinicToday()), createdById: userId } }),
    db.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_STAGE', entity: 'ProstheticOrder', entityId: orderId, metadata: { de: pedido.stage, para: 'INSTALL_SCHEDULED' } } }),
  ]);
  return { ok: true };
}
