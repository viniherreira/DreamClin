/**
 * Conferências de horário que a tela da agenda e o conector do Flow usam, para
 * as duas portas recusarem as mesmas coisas. Recebem o cliente do banco para
 * poderem rodar dentro de uma transação.
 */
import type { Prisma, PrismaClient } from '@clinicaiq/db';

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
