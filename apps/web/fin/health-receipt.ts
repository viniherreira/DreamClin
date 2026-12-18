import 'server-only';

import { decrypt, prisma } from '@clinicaiq/db';
import { receitaSaudeEnabled } from '@/lib/feature-flags';
import { dateToDay, dayToDate, type Day } from '@/lib/financeiro/dates';
import { guessOccupation, monthRange, splitReceipts, type LeftOut, type ReceiptInput, type ReceiptLine } from '@/lib/financeiro/health-receipt';
import { toCents } from '@/lib/financeiro/money';
import { planHasFeature } from './flag';
import type { FinContext } from './guard';

/** Leitura do banco para o arquivo do Receita Saúde. As regras ficam em `lib/financeiro/health-receipt.ts`. */

export async function healthReceiptOn(tenantId: string): Promise<boolean> {
  return (await planHasFeature(tenantId, 'RECEITA_SAUDE')) && (await receitaSaudeEnabled(tenantId));
}

function abrir(valor: string | null, tenantId: string): string | null {
  if (!valor) return null;
  try {
    return decrypt(valor, process.env.ENCRYPTION_MASTER_KEY ?? '', tenantId);
  } catch {
    return null;
  }
}

export interface HealthProfessionalRow {
  id: string;
  name: string;
  active: boolean;
  cpf: string | null;
  occupation: string | null;
  /** Ocupação pela sigla do conselho, enquanto ninguém salvou. */
  suggested: string | null;
  registry: string | null;
}

export async function healthProfessionals(ctx: FinContext): Promise<HealthProfessionalRow[]> {
  const rows = await ctx.db.professional.findMany({
    where: {},
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    select: { id: true, name: true, active: true, council: true, cpfEncrypted: true, healthOccupation: true, healthRegistry: true },
  });
  return rows.map((p) => ({ id: p.id, name: p.name, active: p.active, cpf: abrir(p.cpfEncrypted, ctx.tenantId), occupation: p.healthOccupation, suggested: guessOccupation(p.council), registry: p.healthRegistry }));
}

export async function healthReceipts(ctx: FinContext, professional: { id: string; occupation: string | null }, month: string): Promise<{ lines: ReceiptLine[]; left: LeftOut[] }> {
  const { db, tenantId } = ctx;
  const { from, to } = monthRange(month);
  const movimentos = await db.financialTransaction.findMany({
    where: {
      kind: 'RECEIPT',
      paidOn: { gte: dayToDate(from), lte: dayToDate(to) },
      OR: [{ titleId: null }, { title: { professionalId: professional.id } }, { title: { professionalId: null } }],
    },
    orderBy: [{ paidOn: 'asc' }, { code: 'asc' }],
    select: {
      id: true, code: true, receiptGroupId: true, paidOn: true, amount: true, reversedAt: true, origin: true, methodKind: true, patientId: true, contactId: true,
      title: { select: { professionalId: true, patientId: true, contactId: true, appointmentId: true } },
    },
  });

  const unicos = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))];
  const campos = { id: true, name: true, cpfEncrypted: true, financialResponsibleId: true, financialResponsibleText: true } as const;
  const [pacientes, contatos, consultas] = await Promise.all([
    db.patient.findMany({ where: { id: { in: unicos(movimentos.map((m) => m.patientId ?? m.title?.patientId)) } }, select: campos }),
    db.finContact.findMany({ where: { id: { in: unicos(movimentos.map((m) => m.contactId ?? m.title?.contactId)) } }, select: { id: true, name: true } }),
    db.appointment.findMany({ where: { id: { in: unicos(movimentos.map((m) => m.title?.appointmentId)) } }, select: { id: true, startTime: true } }),
  ]);
  const responsaveis = await db.patient.findMany({ where: { id: { in: unicos(pacientes.map((p) => p.financialResponsibleId)) } }, select: { id: true, name: true, cpfEncrypted: true } });
  const paciente = new Map(pacientes.map((p) => [p.id, p]));
  const contato = new Map(contatos.map((c) => [c.id, c.name]));
  const visita = new Map(consultas.map((c) => [c.id, dateToDay(c.startTime)]));
  const responsavel = new Map(responsaveis.map((p) => [p.id, p]));

  const inputs = movimentos.map((m): ReceiptInput => {
    const p = paciente.get(m.patientId ?? m.title?.patientId ?? '');
    const idContato = m.contactId ?? m.title?.contactId ?? null;
    const outro = p?.financialResponsibleId && p.financialResponsibleId !== p.id ? responsavel.get(p.financialResponsibleId) : undefined;
    return {
      id: m.id,
      code: m.code,
      groupId: m.receiptGroupId,
      paidOn: dateToDay(m.paidOn) as Day,
      cents: toCents(m.amount),
      reversed: Boolean(m.reversedAt),
      professionalId: m.title?.professionalId ?? null,
      patient: p ? { id: p.id, name: p.name, cpf: abrir(p.cpfEncrypted, tenantId) } : null,
      payer: outro ? { name: outro.name, cpf: abrir(outro.cpfEncrypted, tenantId) } : p?.financialResponsibleText?.trim() ? { name: p.financialResponsibleText.trim(), cpf: null } : null,
      company: idContato ? (contato.get(idContato) ?? 'Empresa') : null,
      wallet: !m.title && m.origin === 'WALLET' ? 'IN' : m.methodKind === 'WALLET' ? 'OUT' : null,
      insurance: m.methodKind === 'INSURANCE',
      visitOn: m.title?.appointmentId ? (visita.get(m.title.appointmentId) ?? null) : null,
    };
  });
  return splitReceipts(inputs, professional.id, professional.occupation);
}

export const EXPORT_ACTION = 'HEALTH_RECEIPT_EXPORTED';
export const exportKey = (professionalId: string, month: string) => `${professionalId}:${month}`;

/** Quando este mês já foi baixado: importar duas vezes emite recibo repetido na Receita. */
export async function lastExport(tenantId: string, professionalId: string, month: string): Promise<{ at: Date; by: string | null } | null> {
  const r = await prisma.auditLog.findFirst({ where: { tenantId, action: EXPORT_ACTION, entityId: exportKey(professionalId, month) }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, user: { select: { name: true } } } });
  return r ? { at: r.createdAt, by: r.user?.name ?? null } : null;
}
