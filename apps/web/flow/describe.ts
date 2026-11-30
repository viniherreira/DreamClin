import 'server-only';

/**
 * O que um pedido quer dizer, lido na hora para quem vai aprovar. É a única
 * saída de nome de paciente para o Flow, que não a grava.
 */
import { getTenantClient } from '@clinicaiq/db';
import { wallClockTime, wallDateBR } from '@/lib/tz';
import { wallDate } from './dates';
import type { Args } from './tools';

export interface Line {
  label: string;
  value: string;
}

const MISSING = 'não encontrado';
const when = (d: Date) => `${wallDateBR(d)} às ${wallClockTime(d)}`;
const asked = (args: Args) => {
  const d = wallDate(args.data ?? '', args.hora ?? '');
  return d ? when(d) : 'data inválida';
};

/** `null` para o que não tem descrição (consultas e ferramentas desconhecidas). */
export async function describe(tenantId: string, tool: string, args: Args): Promise<Line[] | null> {
  const db = getTenantClient(tenantId);
  if (tool === 'criar_agendamento') {
    const [paciente, profissional, procedimento] = await Promise.all([
      db.patient.findFirst({ where: { id: args.pacienteId ?? '' }, select: { name: true } }),
      db.professional.findFirst({ where: { id: args.profissionalId ?? '' }, select: { name: true } }),
      args.procedimentoId
        ? db.procedure.findFirst({ where: { id: args.procedimentoId }, select: { name: true } })
        : null,
    ]);
    return [
      { label: 'Paciente', value: paciente?.name ?? MISSING },
      { label: 'Profissional', value: profissional?.name ?? MISSING },
      ...(args.procedimentoId ? [{ label: 'Procedimento', value: procedimento?.name ?? MISSING }] : []),
      { label: 'Quando', value: asked(args) },
    ];
  }

  if (!['remarcar_agendamento', 'confirmar_agendamento', 'cancelar_agendamento'].includes(tool)) return null;
  const a = await db.appointment.findFirst({
    where: { id: args.agendamentoId ?? '' },
    select: { startTime: true, patient: { select: { name: true } }, professional: { select: { name: true } } },
  });
  if (!a) return [{ label: 'Agendamento', value: MISSING }];
  return [
    { label: 'Paciente', value: a.patient.name },
    { label: 'Profissional', value: a.professional.name },
    { label: 'Quando', value: when(a.startTime) },
    ...(tool === 'remarcar_agendamento' ? [{ label: 'Novo horário', value: asked(args) }] : []),
    ...(tool === 'cancelar_agendamento' && args.motivo ? [{ label: 'Motivo', value: args.motivo }] : []),
  ];
}
