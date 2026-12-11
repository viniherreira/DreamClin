import 'server-only';
import { Prisma } from '@clinicaiq/db';

/**
 * Trava a agenda de um profissional até o fim da transação. Dois pedidos para
 * o mesmo horário (dois pacientes no site, ou a recepção e o site juntos) não
 * passam os dois pela conferência: o segundo espera aqui e, quando confere,
 * já enxerga o horário que o primeiro gravou. Conferir e gravar precisam estar
 * na mesma transação desta trava.
 */
export async function lockProfessionalAgenda(
  tx: { $executeRaw: (query: Prisma.Sql) => Prisma.PrismaPromise<number> },
  tenantId: string,
  professionalId: string,
): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${professionalId}`}))`);
}
