import 'server-only';

/**
 * O Flow só guarda identificadores; os nomes são lidos aqui, pelo cliente do
 * tenant. Id de outra clínica simplesmente não é achado.
 */
import { getTenantClient } from '@clinicaiq/db';
import type { Nomes } from './frases';

export async function nomesDe(
  tenantId: string,
  acoes: { args: Record<string, string | undefined> }[],
): Promise<Nomes> {
  const db = getTenantClient(tenantId);
  const ids = (campo: string) => ({
    in: [...new Set(acoes.map((a) => a.args[campo]).filter((v): v is string => typeof v === 'string' && v !== ''))],
  });
  const nome = { id: true, name: true } as const;
  const [pacientes, profissionais, procedimentos, agendamentos] = await Promise.all([
    db.patient.findMany({ where: { id: ids('pacienteId') }, select: nome }),
    db.professional.findMany({ where: { id: ids('profissionalId') }, select: nome }),
    db.procedure.findMany({ where: { id: ids('procedimentoId') }, select: nome }),
    db.appointment.findMany({
      where: { id: ids('agendamentoId') },
      select: { id: true, startTime: true, patient: { select: { name: true } }, professional: { select: { name: true } } },
    }),
  ]);
  const mapa = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  return {
    pacientes: mapa(pacientes),
    profissionais: mapa(profissionais),
    procedimentos: mapa(procedimentos),
    agendamentos: new Map(
      agendamentos.map((a) => [
        a.id,
        { paciente: a.patient.name, profissional: a.professional.name, inicio: a.startTime },
      ]),
    ),
  };
}
