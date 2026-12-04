/**
 * Clínica fictícia com respostas conhecidas, para avaliar o assistente
 * (docs/avaliacao-assistente-gabarito.md). Os dias são relativos a hoje.
 *
 *   pnpm --filter @clinicaiq/db exec tsx prisma/assistente-avaliacao.ts
 *
 * Cria `clinica-avaliacao` uma vez; se já existir, não mexe. Só em banco local.
 */
import { PrismaClient } from '@prisma/client';
import { encrypt } from '../src/encryption';

const LOCAL = ['localhost', '127.0.0.1', 'db', 'postgres'];
const prisma = new PrismaClient();

const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const dia = (n: number) => new Date(Date.parse(`${hoje}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Hora de parede, como a agenda grava. */
const parede = (n: number, hora: string) => new Date(`${dia(n)}T${hora}:00Z`);
/** Instante real no relógio da clínica. */
const instante = (n: number, hora = '12:00') => new Date(`${dia(n)}T${hora}:00-03:00`);

async function main() {
  const chave = process.env.ENCRYPTION_MASTER_KEY;
  const host = new URL(process.env.DATABASE_URL ?? 'postgres://sem-banco').hostname;
  if (!chave) throw new Error('Defina ENCRYPTION_MASTER_KEY.');
  if (!LOCAL.includes(host)) throw new Error(`Só em banco local; este é ${host}.`);
  const slug = 'clinica-avaliacao';
  const existe = await prisma.tenant.findFirst({ where: { slug }, include: { users: true } });
  if (existe) return console.log(existe.users.map((u) => `${u.role} ${u.id}`).join('\n'));

  const t = await prisma.tenant.create({ data: { clerkOrgId: 'org_avaliacao', name: 'Clínica Avaliação', slug } });
  const tenantId = t.id;
  await prisma.subscription.create({
    data: {
      tenantId, tier: 'CLINICA', status: 'ACTIVE', crmEnabled: true, assistantEnabled: true,
      currentPeriodEnd: new Date(Date.now() + 365 * 86_400_000),
    },
  });
  const usuario = (clerk: string, name: string, role: 'OWNER' | 'RECEPTIONIST') =>
    prisma.user.create({ data: { tenantId, clerkUserId: clerk, email: `${clerk}@exemplo.test`, name, role, crmSeat: true } });
  const dono = await usuario('av_dono', 'Dono Avaliação', 'OWNER');
  const recepcao = await usuario('av_recepcao', 'Recepção Avaliação', 'RECEPTIONIST');

  const profissional = async (name: string) => {
    const p = await prisma.professional.create({ data: { tenantId, name } });
    await prisma.professionalSchedule.createMany({
      data: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ professionalId: p.id, dayOfWeek, startTime: '08:00', endTime: '18:00' })),
    });
    return p.id;
  };
  const ana = await profissional('Dra. Ana Lima');
  const pedro = await profissional('Dr. Pedro Sá');
  const procedimento = async (name: string, durationMinutes: number) =>
    (await prisma.procedure.create({ data: { tenantId, name, basePrice: 100, durationMinutes } })).id;
  const limpeza = await procedimento('Limpeza', 30);
  const avaliacao = await procedimento('Avaliação', 30);
  const implante = await procedimento('Implante', 60);

  let numero = 100;
  const paciente = async (name: string) =>
    (await prisma.patient.create({
      data: { tenantId, name, controlNumber: ++numero, phoneEncrypted: encrypt('11900000000', chave, tenantId) },
    })).id;
  const maria = await paciente('Maria Souza');
  const joao = await paciente('João Lima');
  const carla = await paciente('Carla Mendes');
  const bruno = await paciente('Bruno Alves');

  const marcar = (n: number, hora: string, fim: string, patientId: string, professionalId: string, procedureId: string, status: string) =>
    prisma.appointment.create({
      data: { tenantId, patientId, professionalId, procedureId, startTime: parede(n, hora), endTime: parede(n, fim), status: status as never },
    });
  await marcar(1, '09:00', '09:30', maria, ana, limpeza, 'CONFIRMED');
  await marcar(1, '10:00', '10:30', joao, ana, avaliacao, 'SCHEDULED');
  await marcar(1, '14:00', '15:00', carla, pedro, implante, 'CONFIRMED');
  await marcar(-1, '11:00', '11:30', bruno, ana, avaliacao, 'MISSED');
  await marcar(2, '09:00', '09:30', bruno, ana, limpeza, 'SCHEDULED');
  await marcar(3, '08:00', '08:30', maria, ana, limpeza, 'SCHEDULED');
  await marcar(3, '09:00', '09:30', joao, pedro, avaliacao, 'SCHEDULED');
  await marcar(3, '16:00', '17:00', carla, ana, implante, 'SCHEDULED');

  const pagar = (patientId: string, amount: number, method: string, n: number) =>
    prisma.payment.create({ data: { tenantId, patientId, amount, method, paidAt: instante(n) } });
  await pagar(maria, 150, 'PIX', 0);
  await pagar(joao, 80, 'CASH', -1);
  await pagar(carla, 300, 'PIX', -20);

  const orcar = (n: number, patientId: string, total: number, status: string, enviado: number, aprovado?: number) =>
    prisma.quote.create({
      data: {
        tenantId, patientId, number: n, publicToken: `avaliacao_${n}`, status: status as never,
        subtotal: total, total, validUntil: new Date(Date.now() + 60 * 86_400_000), sentAt: instante(enviado),
        acceptedAt: aprovado === undefined ? null : instante(aprovado),
      },
    });
  await orcar(1, maria, 500, 'ACCEPTED', -5, 0);
  await orcar(2, joao, 1200, 'SENT', -10);
  await orcar(3, carla, 300, 'ACCEPTED', -30, -25);
  await orcar(4, bruno, 400, 'SENT', -2);

  // Pagamentos do João e da Maria entram contra o que devem; o João não tem orçamento aprovado.
  const funil = await prisma.pipeline.create({ data: { tenantId, name: 'Captação' } });
  const etapa = await prisma.pipelineStage.create({ data: { tenantId, pipelineId: funil.id, name: 'Novo', color: 'teal', order: 0 } });
  const lead = async (name: string, criado: number, ultima: 'INBOUND' | 'OUTBOUND') => {
    const l = await prisma.lead.create({
      data: {
        tenantId, name, stageId: etapa.id, createdAt: instante(criado),
        phoneEncrypted: encrypt('11911111111', chave, tenantId), phoneHash: `av_${name}`,
      },
    });
    const c = await prisma.conversation.create({
      data: {
        tenantId, leadId: l.id, phoneEncrypted: encrypt('11911111111', chave, tenantId), phoneHash: `av_c_${name}`,
        awaitingReply: ultima === 'INBOUND',
      },
    });
    await prisma.chatMessage.create({
      data: { tenantId, conversationId: c.id, direction: ultima, origin: ultima === 'INBOUND' ? 'CONTACT' : 'CRM', externalId: `av_${name}`, at: instante(criado, '13:00') },
    });
  };
  await lead('Rita Campos', -1, 'INBOUND');
  await lead('Sérgio Dias', -1, 'OUTBOUND');
  await lead('Lúcia Prado', -10, 'OUTBOUND');

  console.log(`OWNER ${dono.id}\nRECEPTIONIST ${recepcao.id}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
