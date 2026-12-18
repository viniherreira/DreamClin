import 'server-only';

import { prisma } from '@clinicaiq/db';
import { aestheticToolsEnabled, clinicTemplatesEnabled } from './feature-flags';
import { addDays, dateToDay, dayToDate, type Day } from './financeiro/dates';
import { REVIEW_LEAD_DAYS, returnDue, returnReason, type ReturnKind } from './procedure-returns';
import { readonlyTenants } from './tenant-standing';
import { dispatchReturnMessage } from './whatsapp';

/**
 * O aviso de retorno pelo WhatsApp: "Revisão da toxina" três dias antes da
 * data, para dar tempo de marcar, e "Hora de reaplicar o preenchimento" no dia.
 *
 * Aqui só conta atendimento marcado como comparecido. O Retorno aceita consulta
 * passada sem baixa, porque ali alguém confere antes de ligar; mensagem que sai
 * sozinha não pode supor que a pessoa veio.
 */

/** Se a rotina falhar um dia, recupera os anteriores. Quem liga o aviso hoje não dispara o histórico. */
const CATCH_UP_DAYS = 3;

export interface ReturnCandidate {
  patientId: string;
  procedureId: string;
  kind: ReturnKind;
  dueOn: Day;
  reason: string;
}

/** Clínicas com o aviso ligado, texto aprovado, API oficial ativa e conta que pode gravar. */
export async function returnTenants(): Promise<string[]> {
  const aprovados = await prisma.messageTemplate.findMany({
    where: { purpose: 'RETURN', status: 'APPROVED', tenant: { whatsappSession: { notifyReturn: true }, whatsappCloudAccount: { active: true } } },
    select: { tenantId: true },
    distinct: ['tenantId'],
  });
  const ligadas: string[] = [];
  for (const { tenantId } of aprovados) if ((await clinicTemplatesEnabled(tenantId)) && (await aestheticToolsEnabled(tenantId))) ligadas.push(tenantId);
  const semPlano = await readonlyTenants(ligadas);
  return ligadas.filter((t) => !semPlano.has(t));
}

export async function returnCandidates(tenantId: string, today: Day): Promise<ReturnCandidate[]> {
  const procedimentos = await prisma.procedure.findMany({
    where: { tenantId, deletedAt: null, OR: [{ reviewAfterDays: { gt: 0 } }, { recurrenceIntervalDays: { gt: 0 } }] },
    select: { id: true, name: true, reviewAfterDays: true, recurrenceIntervalDays: true },
  });
  const regras = procedimentos.flatMap((p) => [
    ...(p.reviewAfterDays ? [{ ...p, kind: 'REVIEW' as const, days: p.reviewAfterDays, lead: Math.min(REVIEW_LEAD_DAYS, p.reviewAfterDays - 1) }] : []),
    ...(p.recurrenceIntervalDays ? [{ ...p, kind: 'REPEAT' as const, days: p.recurrenceIntervalDays, lead: 0 }] : []),
  ]);

  const achados: (ReturnCandidate & { doneAt: Date })[] = [];
  for (const r of regras) {
    const ultimo = addDays(today, r.lead - r.days);
    const feitos = await prisma.appointment.findMany({
      where: {
        tenantId,
        status: 'ATTENDED',
        startTime: { gte: dayToDate(addDays(ultimo, 1 - CATCH_UP_DAYS)), lt: dayToDate(addDays(ultimo, 1)) },
        OR: [{ procedureId: r.id }, { items: { some: { tenantId, procedureId: r.id } } }],
        patient: { active: true, deletedAt: null, whatsappOptOut: false },
      },
      select: { patientId: true, startTime: true },
    });
    for (const f of feitos) {
      achados.push({ patientId: f.patientId, procedureId: r.id, kind: r.kind, dueOn: returnDue(dateToDay(f.startTime), r.days), reason: returnReason(r.kind, r.name), doneAt: f.startTime });
    }
  }
  if (!achados.length) return [];

  // Quem já tem horário marcado não precisa do aviso. Quem voltou depois já fez
  // a revisão, e quem repetiu o procedimento já repetiu.
  const depois = await prisma.appointment.findMany({
    where: { tenantId, patientId: { in: [...new Set(achados.map((a) => a.patientId))] }, status: { notIn: ['CANCELLED', 'MISSED'] }, startTime: { gt: new Date(Math.min(...achados.map((a) => a.doneAt.getTime()))) } },
    select: { patientId: true, startTime: true, procedureId: true, items: { where: { tenantId }, select: { procedureId: true } } },
  });
  return achados
    .filter((a) => !depois.some((d) => d.patientId === a.patientId && d.startTime > a.doneAt && (dateToDay(d.startTime) >= today || a.kind === 'REVIEW' || d.procedureId === a.procedureId || d.items.some((i) => i.procedureId === a.procedureId))))
    .map(({ doneAt: _, ...a }) => a);
}

/**
 * Manda os avisos do dia, até o limite de tempo. O registro vem antes do envio e
 * é único por paciente, procedimento e data: o mesmo aviso nunca sai duas vezes,
 * nem com a rotina rodando de novo. Um paciente com dois motivos recebe um só.
 */
export async function sendReturnReminders(today: Day, deadline: number): Promise<{ sent: number; failed: number; late: number; error: unknown }> {
  const contas = { sent: 0, failed: 0, late: 0, error: null as unknown };
  for (const tenantId of await returnTenants()) {
    const porPaciente = new Map<string, ReturnCandidate[]>();
    for (const c of await returnCandidates(tenantId, today)) porPaciente.set(c.patientId, [...(porPaciente.get(c.patientId) ?? []), c]);
    for (const [patientId, motivos] of porPaciente) {
      // Quem ficar para trás entra amanhã, pelos dias de recuperação.
      if (Date.now() > deadline) {
        contas.late++;
        continue;
      }
      try {
        const novos: ReturnCandidate[] = [];
        for (const m of motivos) {
          const r = await prisma.returnNotice.createMany({ data: [{ tenantId, patientId, procedureId: m.procedureId, kind: m.kind, dueOn: dayToDate(m.dueOn) }], skipDuplicates: true });
          if (r.count) novos.push(m);
        }
        // Se um dos motivos já saiu nestes dias, o outro não vira segunda mensagem.
        if (!novos.length || novos.length < motivos.length) continue;
        const r = await dispatchReturnMessage(tenantId, patientId, novos[0].reason);
        if (!r.success) {
          contas.failed++;
          contas.error ??= new Error(`aviso de retorno não enviado: ${r.error ?? 'sem motivo'}`);
          continue;
        }
        contas.sent++;
        await prisma.returnNotice.updateMany({ where: { tenantId, patientId, procedureId: novos[0].procedureId, kind: novos[0].kind, dueOn: dayToDate(novos[0].dueOn) }, data: { sent: true } });
      } catch (e) {
        contas.failed++;
        contas.error ??= e;
      }
    }
  }
  return contas;
}
