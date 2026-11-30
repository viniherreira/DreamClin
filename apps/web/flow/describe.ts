import 'server-only';

/**
 * O que um pedido quer dizer, lido na hora para quem vai aprovar. É a única
 * saída de nome de paciente para o Flow, que não a grava.
 */
import { prisma } from '@clinicaiq/db';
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

export async function describe(tenantId: string, tool: string, args: Args): Promise<Line[]> {
  if (tool === 'criar_agendamento') {
    const [paciente, profissional, procedimento] = await Promise.all([
      prisma.patient.findFirst({ where: { id: args.pacienteId ?? '', tenantId }, select: { name: true } }),
      prisma.professional.findFirst({ where: { id: args.profissionalId ?? '', tenantId }, select: { name: true } }),
      args.procedimentoId
        ? prisma.procedure.findFirst({ where: { id: args.procedimentoId, tenantId }, select: { name: true } })
        : null,
    ]);
    return [
      { label: 'Paciente', value: paciente?.name ?? MISSING },
      { label: 'Profissional', value: profissional?.name ?? MISSING },
      ...(args.procedimentoId ? [{ label: 'Procedimento', value: procedimento?.name ?? MISSING }] : []),
      { label: 'Quando', value: asked(args) },
    ];
  }

  if (!args.agendamentoId) return [];
  const a = await prisma.appointment.findFirst({
    where: { id: args.agendamentoId, tenantId },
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
