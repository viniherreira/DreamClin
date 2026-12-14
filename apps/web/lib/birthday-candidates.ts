import { prisma, Prisma } from '@clinicaiq/db';
import { WHATSAPP_TEMPLATES } from '@clinicaiq/whatsapp';
import { isBirthdayOn } from './birthdays';

/**
 * Quem faz aniversário no dia (AAAA-MM-DD, dia da clínica), nas clínicas dadas,
 * e ainda não recebeu o parabéns hoje.
 *
 * O filtro do dia fica no banco: antes vinham 2000 pacientes quaisquer com data
 * de nascimento e o filtro era feito aqui, então numa base maior parte dos
 * aniversariantes nunca entrava na lista. A data de nascimento é de parede
 * (meia-noite UTC num `timestamp` sem fuso), então o mês e o dia saem direto da
 * coluna. Quem nasceu em 29/02 entra no 28/02 dos anos que não são bissextos,
 * como na tela de aniversariantes.
 */
export async function birthdayCandidates(tenantIds: string[], today: string): Promise<{ id: string }[]> {
  if (tenantIds.length === 0) return [];
  const [year, month, day] = today.split('-').map(Number);
  const bissexto = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const vinteENoveDeFevereiro = !bissexto && month === 2 && day === 28;

  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT p."id"
    FROM "patients" p
    WHERE p."tenantId" = ANY(${tenantIds})
      AND p."active" = true
      AND p."deletedAt" IS NULL
      AND p."whatsappOptOut" = false
      AND p."birthdayMessages" = true
      AND p."birthDate" IS NOT NULL
      AND (
        (EXTRACT(MONTH FROM p."birthDate") = ${month} AND EXTRACT(DAY FROM p."birthDate") = ${day})
        ${vinteENoveDeFevereiro ? Prisma.sql`OR (EXTRACT(MONTH FROM p."birthDate") = 2 AND EXTRACT(DAY FROM p."birthDate") = 29)` : Prisma.empty}
      )`);
  if (rows.length === 0) return [];

  const startOfDay = new Date(`${today}T00:00:00.000Z`);
  const ids = rows.map((r) => r.id);
  const found: { id: string }[] = [];
  // Em lotes, para a lista de ids não estourar o limite de parâmetros.
  for (let i = 0; i < ids.length; i += 1000) {
    const lote = await prisma.patient.findMany({
      where: {
        id: { in: ids.slice(i, i + 1000) },
        tenantId: { in: tenantIds },
        // Não dá parabéns duas vezes se o cron rodar mais de uma vez no dia.
        messages: {
          none: {
            direction: 'OUTBOUND',
            templateName: WHATSAPP_TEMPLATES.birthday,
            createdAt: { gte: startOfDay },
          },
        },
      },
      select: { id: true, birthDate: true },
    });
    // Confere de novo com a mesma regra da tela, por garantia.
    for (const p of lote) if (p.birthDate && isBirthdayOn(p.birthDate, today)) found.push({ id: p.id });
  }
  return found;
}
