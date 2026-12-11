import 'server-only';

/**
 * Ações do agente na agenda. As mesmas conferências da tela, mais estritas
 * (nunca faz encaixe, só dentro do expediente), e uma `actionId` nunca roda
 * duas vezes.
 *
 * Dentro da transação, só `tx`: com `connection_limit=1`, comum em serverless,
 * uma consulta fora dela espera a própria transação. Por isso o expediente e a
 * unidade são lidos antes.
 *
 * Fora da transação os dados vêm do cliente do tenant. Dentro dela o `prisma` é
 * o cru, e cada consulta leva o `tenantId`.
 */
import { getTenantClient, prisma, type AppointmentStatus, type Prisma } from '@clinicaiq/db';
import { notifyCrm, appointmentStatusEvent, type ClinicEvent } from '@/crm/notify';
import { getTenantModules, writeBlocked } from '@/lib/access';
import { findBlocked, findConflict } from '@/lib/agenda-booking';
import { timeToMin, type DaySchedule } from '@/lib/schedule';
import { mainUnit } from '@/lib/unit-rules';
import { listUnits } from '@/lib/units';
import { wallDate } from './dates';
import { CONSULTAS } from './leituras';
import { autorizar } from './pessoa';
import {
  agendaRulesOf,
  fail,
  isHoliday,
  procedureOf,
  professionalOf,
  READS,
  unitFor,
  wallNow,
  workingDay,
  type Args,
  type Result,
} from './tools';

type Tx = Prisma.TransactionClient;
interface Outcome {
  result: Result;
  event?: ClinicEvent;
}
type Run = (tx: Tx) => Promise<Outcome>;

const OPEN: AppointmentStatus[] = ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'];

const HOLIDAY = fail('holiday', 'a clínica não marca em feriado');

const pad = (n: number) => String(n).padStart(2, '0');
/** "02/12 às 14:00" da hora de parede. Entra no resumo, que não leva nome. */
const quando = (d: Date) =>
  `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} às ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

const no = (code: string, message: string): Outcome => ({ result: fail(code, message) });

function insideWorkingHours(day: DaySchedule | null, start: Date, end: Date): boolean {
  if (!day) return false;
  const from = start.getUTCHours() * 60 + start.getUTCMinutes();
  const to = from + (end.getTime() - start.getTime()) / 60_000;
  const open = timeToMin(day.start);
  const close = timeToMin(day.end);
  if (open === null || close === null || from < open || to > close) return false;
  const lunchStart = timeToMin(day.lunchStart);
  const lunchEnd = timeToMin(day.lunchEnd);
  return !(lunchStart !== null && lunchEnd !== null && from < lunchEnd && to > lunchStart);
}

async function checkSlot(
  tx: Tx,
  tenantId: string,
  professionalId: string,
  day: DaySchedule | null,
  start: Date,
  end: Date,
  ignoreId?: string,
): Promise<Outcome | null> {
  if (start.getTime() < wallNow().getTime()) return no('past_time', 'esse horário já passou');
  if (!insideWorkingHours(day, start, end)) return no('outside_hours', 'fora do expediente');
  // O agente nunca faz encaixe, mesmo que a clínica permita na tela.
  if (await findConflict(tx, tenantId, professionalId, start, end, ignoreId)) return no('slot_taken', 'horário ocupado');
  if (await findBlocked(tx, tenantId, professionalId, start, end)) return no('blocked_slot', 'horário bloqueado');
  return null;
}

/** Trava a agenda do profissional até o fim da transação: dois agentes não pegam o mesmo horário. */
const lockProfessional = (tx: Tx, tenantId: string, professionalId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${professionalId}`}))`;

async function criar(tenantId: string, args: Args): Promise<Result | Run> {
  const start = wallDate(args.data ?? '', args.hora ?? '');
  if (!start) return fail('not_found', 'data ou hora inválida');
  const onde = await unitFor(tenantId, args.unidadeId);
  if (!onde) return fail('unit_required', 'informe a unidade');
  const [paciente, pro, proc, rules] = await Promise.all([
    getTenantClient(tenantId).patient.findFirst({
      where: { id: args.pacienteId ?? '', active: true, deletedAt: null },
      select: { id: true },
    }),
    professionalOf(tenantId, args.profissionalId ?? ''),
    args.procedimentoId ? procedureOf(tenantId, args.procedimentoId) : null,
    agendaRulesOf(tenantId),
  ]);
  if (!paciente || !pro || (args.procedimentoId && !proc)) return fail('not_found', 'cadastro não encontrado');
  if (await isHoliday(tenantId, args.data!, rules)) return HOLIDAY;
  const end = new Date(start.getTime() + (proc?.durationMinutes || rules.defaultDurationMinutes) * 60_000);
  const day = await workingDay(tenantId, pro.id, start, onde);

  return async (tx) => {
    await lockProfessional(tx, tenantId, pro.id);
    const refused = await checkSlot(tx, tenantId, pro.id, day, start, end);
    if (refused) return refused;
    const created = await tx.appointment.create({
      data: {
        tenantId,
        unitId: onde.unit.id,
        patientId: paciente.id,
        professionalId: pro.id,
        procedureId: proc?.id ?? null,
        startTime: start,
        endTime: end,
      },
    });
    return {
      result: { ok: true, data: { id: created.id }, summary: `Agendamento criado para ${quando(start)}` },
      event: { type: 'appointment.created', patientId: paciente.id, appointmentId: created.id },
    };
  };
}

const find = (tenantId: string, id: string) => getTenantClient(tenantId).appointment.findFirst({ where: { id } });

/** Por que este agendamento não pode ser mexido, ou nulo. */
function closed(appointment: { status: AppointmentStatus; startTime: Date }): Result | null {
  if (!OPEN.includes(appointment.status)) return fail('invalid_state', 'o agendamento não está em aberto');
  if (appointment.startTime.getTime() < wallNow().getTime()) return fail('past_time', 'o agendamento já passou');
  return null;
}

async function remarcar(tenantId: string, args: Args): Promise<Result | Run> {
  const start = wallDate(args.data ?? '', args.hora ?? '');
  if (!start) return fail('not_found', 'data ou hora inválida');
  const atual = await find(tenantId, args.agendamentoId ?? '');
  if (!atual) return fail('not_found', 'agendamento não encontrado');
  const refused = closed(atual);
  if (refused) return refused;
  // Agendamento antigo sem unidade é da principal, como na agenda.
  const onde = await unitFor(tenantId, atual.unitId ?? mainUnit(await listUnits(tenantId))?.id);
  if (!onde) return fail('unit_required', 'a unidade do agendamento não está ativa');
  if (await isHoliday(tenantId, args.data!, await agendaRulesOf(tenantId))) return HOLIDAY;
  const end = new Date(start.getTime() + (atual.endTime.getTime() - atual.startTime.getTime()));
  const day = await workingDay(tenantId, atual.professionalId, start, onde);

  return async (tx) => {
    await lockProfessional(tx, tenantId, atual.professionalId);
    const busy = await checkSlot(tx, tenantId, atual.professionalId, day, start, end, atual.id);
    if (busy) return busy;
    // Como o arrastar da agenda: muda o horário, não a situação.
    const { count } = await tx.appointment.updateMany({
      where: { id: atual.id, tenantId, status: { in: OPEN } },
      data: { startTime: start, endTime: end },
    });
    if (!count) return no('invalid_state', 'o agendamento mudou enquanto isso');
    return {
      result: { ok: true, data: { id: atual.id }, summary: `Agendamento remarcado para ${quando(start)}` },
      event: { type: 'appointment.rescheduled', patientId: atual.patientId, appointmentId: atual.id },
    };
  };
}

function setStatus(status: 'CONFIRMED' | 'CANCELLED', summary: string) {
  return async (tenantId: string, args: Args): Promise<Result | Run> => {
    const atual = await find(tenantId, args.agendamentoId ?? '');
    if (!atual) return fail('not_found', 'agendamento não encontrado');
    const refused = closed(atual);
    if (refused) return refused;

    return async (tx) => {
      const { count } = await tx.appointment.updateMany({
        where: { id: atual.id, tenantId, status: { in: OPEN } },
        data: { status, cancelReason: status === 'CANCELLED' ? (args.motivo ?? null) : null },
      });
      if (!count) return no('invalid_state', 'o agendamento mudou enquanto isso');
      return {
        result: { ok: true, data: { id: atual.id }, summary },
        event: { type: appointmentStatusEvent(status), patientId: atual.patientId, appointmentId: atual.id },
      };
    };
  };
}

const ACTIONS: Record<string, (tenantId: string, args: Args) => Promise<Result | Run>> = {
  criar_agendamento: criar,
  remarcar_agendamento: remarcar,
  confirmar_agendamento: setStatus('CONFIRMED', 'Agendamento confirmado'),
  cancelar_agendamento: setStatus('CANCELLED', 'Agendamento cancelado'),
};

const stored = (tenantId: string, row: { tenantId: string; response: unknown }): Result =>
  row.tenantId === tenantId ? (row.response as Result) : fail('not_found', 'ação desconhecida');

export async function execute(
  tenantId: string,
  tool: string,
  args: Args,
  actionId: string,
  /** Id do usuário para quem o agente age, quando informado. */
  onBehalfOf?: string,
): Promise<Result> {
  // `hasOwn`: "constructor" e afins não são ferramentas.
  const conhecida = Object.hasOwn(READS, tool) || Object.hasOwn(CONSULTAS, tool) || Object.hasOwn(ACTIONS, tool);
  if (!conhecida) return fail('not_found', 'ferramenta desconhecida');
  // Sem o módulo, a tela não mostra: o agente também não vê. Leads são do CRM; o resto, da agenda.
  const modules = await getTenantModules(tenantId);
  if (tool === 'listar_leads' ? !modules.crm : !modules.clinic) {
    return fail('not_enabled', 'isso não faz parte do plano da clínica');
  }
  const quem = await autorizar(tenantId, tool, onBehalfOf);
  if ('ok' in quem) return quem;
  if (Object.hasOwn(READS, tool)) return READS[tool](tenantId, args);
  // As consultas de dinheiro e leads só chegam aqui com a pessoa conferida.
  if (Object.hasOwn(CONSULTAS, tool)) return CONSULTAS[tool](tenantId, args, quem.pessoa!);

  // Repetição de algo já feito responde igual, mesmo que a agenda tenha mudado.
  // Sem filtro de tenant de propósito: a ação de outra clínica tem de ser recusada, não refeita.
  const done = await prisma.flowExecution.findUnique({ where: { actionId } });
  if (done) return stored(tenantId, done);
  if (await writeBlocked(tenantId)) return fail('subscription_blocked', 'assinatura com pendência');

  const prepared = await ACTIONS[tool](tenantId, args);
  if (typeof prepared !== 'function') return prepared;

  let event: ClinicEvent | undefined;
  const result = await prisma.$transaction(
    async (tx) => {
      // Uma segunda entrega da mesma ação espera aqui e depois acha a resposta.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${actionId}))`;
      const again = await tx.flowExecution.findUnique({ where: { actionId } });
      if (again) return stored(tenantId, again);
      const outcome = await prepared(tx);
      event = outcome.event;
      await tx.flowExecution.create({
        data: { tenantId, actionId, response: outcome.result as Prisma.InputJsonValue },
      });
      return outcome.result;
    },
    { timeout: 10_000 },
  );
  // Depois de gravado; `notifyCrm` nunca lança.
  if (event) await notifyCrm(tenantId, event);
  return result;
}
