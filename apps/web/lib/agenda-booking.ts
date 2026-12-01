/**
 * Conferências de horário que a tela da agenda e o conector do Flow usam, para
 * as duas portas recusarem as mesmas coisas. Recebem o cliente do banco para
 * poderem rodar dentro de uma transação.
 */
import { prisma, type Prisma, type PrismaClient } from '@clinicaiq/db';
import { holidayOn } from './holidays';

type Db = Prisma.TransactionClient | PrismaClient;

/** Outro agendamento do profissional no intervalo. */
export function findConflict(
  db: Db,
  tenantId: string,
  professionalId: string,
  start: Date,
  end: Date,
  excludeId?: string,
) {
  return db.appointment.findFirst({
    where: {
      tenantId,
      professionalId,
      status: { notIn: ['CANCELLED', 'MISSED'] },
      NOT: excludeId ? { id: excludeId } : undefined,
      AND: [{ startTime: { lt: end } }, { endTime: { gt: start } }],
    },
    // O profissional não está em duas unidades ao mesmo tempo: confere em todas.
    include: { patient: { select: { name: true } }, unit: { select: { name: true } } },
  });
}

/** Horário bloqueado do profissional que cruza o intervalo. */
export function findBlocked(db: Db, tenantId: string, professionalId: string, start: Date, end: Date) {
  return db.blockedSlot.findFirst({
    where: { tenantId, professionalId, AND: [{ startTime: { lt: end } }, { endTime: { gt: start } }] },
  });
}

/** Os feriados que a própria clínica cadastrou no período. */
export async function clinicHolidays(tenantId: string, from: string, to: string) {
  const rows = await prisma.holiday.findMany({
    where: { tenantId, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
    select: { date: true, name: true },
  });
  return rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), name: r.name }));
}

/** Mensagem para quem tenta marcar num feriado, ou nulo se pode. */
export async function holidayBlock(tenantId: string, date: string, block: boolean): Promise<string | null> {
  if (!block) return null;
  const f = holidayOn(date, await clinicHolidays(tenantId, date, date));
  return f ? `${f.name} é feriado e a clínica não marca em feriado (Configurações › Feriados).` : null;
}
