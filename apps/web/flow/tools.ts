import 'server-only';

/** Leituras do conector. Tudo pelo cliente do tenant da ligação; nada de telefone, CPF ou prontuário. */
import { getTenantClient, prisma } from '@clinicaiq/db';
import { holidayBlock } from '@/lib/agenda-booking';
import { readAgendaRules, type AgendaRules } from '@/lib/agenda-rules';
import { clinicNow, freeSlots } from '@/lib/availability';
import { pacienteAgendaEnabled } from '@/lib/feature-flags';
import { wallClockTime } from '@/lib/tz';
import { mainUnit } from '@/lib/unit-rules';
import { listUnits } from '@/lib/units';
import { buildWorkingDaysMap } from '@/lib/working-hours';
import { wallDate } from './dates';

export type Result =
  | { ok: true; data?: unknown; summary?: string }
  | { ok: false; error: { code: string; message: string } };

export const fail = (code: string, message: string): Result => ({ ok: false, error: { code, message } });

/** Os argumentos chegam validados pelo esquema do manifesto; quase todos são texto. */
export type Args = Record<string, string | undefined>;

export async function unitFor(tenantId: string, unidadeId?: string) {
  const all = await listUnits(tenantId);
  const active = all.filter((u) => u.active);
  const unit = unidadeId ? active.find((u) => u.id === unidadeId) : active.length === 1 ? active[0] : null;
  return unit ? { unit, main: mainUnit(all)! } : null;
}

export type Onde = NonNullable<Awaited<ReturnType<typeof unitFor>>>;

/** Expediente naquele dia (nulo = não atende): vale a escala por dia, com folgas e plantões. */
export async function workingDay(tenantId: string, professionalId: string, date: Date, onde: Onde) {
  const day = date.toISOString().slice(0, 10);
  const map = await buildWorkingDaysMap(tenantId, [professionalId], day, day, {
    unitId: onde.unit.id,
    mainId: onde.main.id,
    businessHours: onde.unit.businessHours,
  });
  return map[professionalId]?.[day] ?? null;
}

/** O feriado vale como na tela: só com a agenda nova e o bloqueio ligado. */
export async function isHoliday(tenantId: string, date: string, rules: AgendaRules): Promise<boolean> {
  if (!rules.blockHolidays || !(await pacienteAgendaEnabled(tenantId))) return false;
  return (await holidayBlock(tenantId, date, true)) !== null;
}

/** Agora no relógio de parede da clínica, no mesmo formato do banco. */
export function wallNow(): Date {
  const { date, minutes } = clinicNow();
  return new Date(wallDate(date)!.getTime() + minutes * 60_000);
}

export const professionalOf = (tenantId: string, id: string) =>
  getTenantClient(tenantId).professional.findFirst({ where: { id, active: true }, select: { id: true } });

export const procedureOf = (tenantId: string, id: string) =>
  getTenantClient(tenantId).procedure.findFirst({
    where: { id, active: true, deletedAt: null },
    select: { id: true, durationMinutes: true },
  });

export async function agendaRulesOf(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  return readAgendaRules(tenant?.settings);
}

async function listarProfissionais(tenantId: string): Promise<Result> {
  const [profissionais, unidades] = await Promise.all([
    getTenantClient(tenantId).professional.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 100,
    }),
    listUnits(tenantId),
  ]);
  return {
    ok: true,
    data: {
      profissionais: profissionais.map((p) => ({ id: p.id, nome: p.name })),
      unidades: unidades.filter((u) => u.active).map((u) => ({ id: u.id, nome: u.name })),
    },
  };
}

async function buscarPaciente(tenantId: string, args: Args): Promise<Result> {
  // Mesma busca por palavras da agenda.
  const words = (args.nome ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.join('').length < 3) return fail('not_found', 'informe pelo menos 3 letras');
  const pacientes = await getTenantClient(tenantId).patient.findMany({
    where: {
      deletedAt: null,
      active: true,
      AND: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })),
    },
    select: { id: true, name: true, controlNumber: true },
    orderBy: { name: 'asc' },
    take: 10,
  });
  return {
    ok: true,
    data: { pacientes: pacientes.map((p) => ({ id: p.id, nome: p.name, numero: p.controlNumber })) },
  };
}

async function horariosLivres(tenantId: string, args: Args): Promise<Result> {
  const dia = wallDate(args.data ?? '');
  if (!dia) return fail('not_found', 'dia inválido');
  const onde = await unitFor(tenantId, args.unidadeId);
  if (!onde) return fail('unit_required', 'informe a unidade');
  const [pro, proc, rules] = await Promise.all([
    professionalOf(tenantId, args.profissionalId ?? ''),
    args.procedimentoId ? procedureOf(tenantId, args.procedimentoId) : null,
    agendaRulesOf(tenantId),
  ]);
  if (!pro || (args.procedimentoId && !proc)) return fail('not_found', 'profissional ou procedimento não encontrado');

  const duracao = proc?.durationMinutes || rules.defaultDurationMinutes;
  const agora = clinicNow();
  if (args.data! < agora.date) return { ok: true, data: { horarios: [], duracaoMinutos: duracao } };
  if (await isHoliday(tenantId, args.data!, rules)) {
    return { ok: true, data: { horarios: [], duracaoMinutos: duracao, aviso: 'feriado: a clínica não marca nesse dia' } };
  }

  const fim = new Date(dia.getTime() + 24 * 60 * 60_000);
  const db = getTenantClient(tenantId);
  const window = { professionalId: pro.id, startTime: { lt: fim }, endTime: { gt: dia } };
  const [day, appts, blocks] = await Promise.all([
    workingDay(tenantId, pro.id, dia, onde),
    // Mesmo critério de ocupado da conferência: o que se oferece é o que se aceita.
    db.appointment.findMany({
      where: { ...window, status: { notIn: ['CANCELLED', 'MISSED'] } },
      select: { startTime: true, endTime: true },
    }),
    db.blockedSlot.findMany({ where: window, select: { startTime: true, endTime: true } }),
  ]);
  const minutes = (d: Date) => Math.min(1440, Math.max(0, Math.round((d.getTime() - dia.getTime()) / 60_000)));
  const horarios = freeSlots({
    day,
    busy: [...appts, ...blocks].map((x): [number, number] => [minutes(x.startTime), minutes(x.endTime)]),
    durationMin: duracao,
    stepMin: duracao,
    notBeforeMin: args.data === agora.date ? agora.minutes : 0,
  });
  return { ok: true, data: { horarios, duracaoMinutos: duracao } };
}

async function agendamentosDoPaciente(tenantId: string, args: Args): Promise<Result> {
  const agendamentos = await getTenantClient(tenantId).appointment.findMany({
    where: {
      patientId: args.pacienteId ?? '',
      patient: { tenantId, deletedAt: null },
      startTime: { gt: wallNow() },
    },
    select: { id: true, startTime: true, status: true, professional: { select: { name: true } } },
    orderBy: { startTime: 'asc' },
    take: 20,
  });
  return {
    ok: true,
    data: {
      agendamentos: agendamentos.map((a) => ({
        id: a.id,
        data: a.startTime.toISOString().slice(0, 10),
        hora: wallClockTime(a.startTime),
        profissional: a.professional.name,
        situacao: a.status,
      })),
    },
  };
}

/** Teto de uma leitura do dia; clínica grande filtra por profissional. */
const AGENDA_MAX = 100;

async function agendaDoDia(tenantId: string, args: Args): Promise<Result> {
  const dia = wallDate(args.data ?? '');
  if (!dia) return fail('not_found', 'dia inválido');
  if (args.profissionalId && !(await professionalOf(tenantId, args.profissionalId))) {
    return fail('not_found', 'profissional não encontrado');
  }
  const rows = await getTenantClient(tenantId).appointment.findMany({
    where: {
      startTime: { gte: dia, lt: new Date(dia.getTime() + 24 * 60 * 60_000) },
      status: { not: 'CANCELLED' },
      patient: { tenantId, deletedAt: null },
      ...(args.profissionalId ? { professionalId: args.profissionalId } : {}),
    },
    select: {
      id: true,
      startTime: true,
      endTime: true,
      status: true,
      patient: { select: { id: true, name: true } },
      professional: { select: { name: true } },
      procedure: { select: { name: true } },
      unit: { select: { name: true } },
    },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    take: AGENDA_MAX + 1,
  });
  return {
    ok: true,
    data: {
      data: args.data,
      agendamentos: rows.slice(0, AGENDA_MAX).map((a) => ({
        id: a.id,
        hora: wallClockTime(a.startTime),
        fim: wallClockTime(a.endTime),
        paciente: { id: a.patient.id, nome: a.patient.name },
        profissional: a.professional.name,
        procedimento: a.procedure?.name ?? null,
        // Só em clínica com unidade gravada no agendamento.
        ...(a.unit ? { unidade: a.unit.name } : {}),
        situacao: a.status,
      })),
      cortado: rows.length > AGENDA_MAX,
    },
  };
}

async function listarProcedimentos(tenantId: string): Promise<Result> {
  const procedimentos = await getTenantClient(tenantId).procedure.findMany({
    where: { active: true, deletedAt: null },
    select: { id: true, name: true, durationMinutes: true },
    orderBy: { name: 'asc' },
    take: 200,
  });
  return {
    ok: true,
    data: { procedimentos: procedimentos.map((p) => ({ id: p.id, nome: p.name, duracaoMinutos: p.durationMinutes })) },
  };
}

export const READS: Record<string, (tenantId: string, args: Args) => Promise<Result>> = {
  listar_profissionais: listarProfissionais,
  buscar_paciente: buscarPaciente,
  horarios_livres: horariosLivres,
  agendamentos_do_paciente: agendamentosDoPaciente,
  agenda_do_dia: agendaDoDia,
  listar_procedimentos: listarProcedimentos,
};
