/**
 * Dados fictícios para testar o conector do Flow numa clínica de teste:
 * uma profissional com expediente, um paciente e um procedimento. Pode rodar de novo.
 *
 *   pnpm --filter @clinicaiq/db exec tsx prisma/flow-dados-teste.ts <slug-ou-id>
 *
 * Recusa qualquer banco que não seja local.
 */
import { PrismaClient } from '@prisma/client';
import { encrypt } from '../src/encryption';

const LOCAL = ['localhost', '127.0.0.1', 'db', 'postgres'];
const prisma = new PrismaClient();

async function main() {
  const [alvo] = process.argv.slice(2);
  const key = process.env.ENCRYPTION_MASTER_KEY;
  const host = new URL(process.env.DATABASE_URL ?? 'postgres://sem-banco').hostname;
  if (!alvo || !key) throw new Error('Informe a clínica e defina ENCRYPTION_MASTER_KEY.');
  if (!LOCAL.includes(host)) throw new Error(`Só em banco local; este é ${host}.`);

  const tenant = await prisma.tenant.findFirst({ where: { OR: [{ id: alvo }, { slug: alvo }] } });
  if (!tenant) throw new Error(`Clínica não encontrada: ${alvo}`);
  const tenantId = tenant.id;

  const pro =
    (await prisma.professional.findFirst({ where: { tenantId, name: 'Dra. Teste' } })) ??
    (await prisma.professional.create({ data: { tenantId, name: 'Dra. Teste' } }));
  // Sem expediente não há horário livre: segunda a sábado, das 8h às 18h.
  if (!(await prisma.professionalSchedule.count({ where: { professionalId: pro.id } }))) {
    await prisma.professionalSchedule.createMany({
      data: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        professionalId: pro.id,
        dayOfWeek,
        startTime: '08:00',
        endTime: '18:00',
      })),
    });
  }
  if (!(await prisma.patient.findFirst({ where: { tenantId, name: 'Joana Fictícia' } }))) {
    await prisma.patient.create({
      data: {
        tenantId,
        name: 'Joana Fictícia',
        controlNumber: 90001,
        phoneEncrypted: encrypt('11999990000', key, tenantId),
      },
    });
  }
  if (!(await prisma.procedure.findFirst({ where: { tenantId, name: 'Limpeza' } }))) {
    await prisma.procedure.create({ data: { tenantId, name: 'Limpeza', basePrice: 150, durationMinutes: 30 } });
  }
  console.log(`Dados de teste prontos em ${tenant.slug}.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
