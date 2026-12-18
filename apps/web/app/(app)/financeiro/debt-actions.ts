'use server';

import { revalidatePath } from 'next/cache';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { collectionReadiness, sendManualCollection, type CollectionReadiness } from '@/fin/collection';
import { BOOKING_RELEASE, bookingPendency, debtBlockOn, openTitles, patientDebtBadge, ruleTemplates, type BookingPendency } from '@/fin/debt-block';
import { finContext, finRead, finWrite } from '@/fin/guard';
import type { DebtBadge } from '@/lib/financeiro/debt-block';
import { dateToDay, daysBetween, type Day } from '@/lib/financeiro/dates';
import { toCents } from '@/lib/financeiro/money';
import { clinicToday } from '@/lib/tz';

/**
 * Pendência do paciente: o aviso ao agendar, o pedido de liberação, o selo com
 * as contas em aberto e o "Enviar cobrança pelo WhatsApp".
 */

const RELEASE_MINUTES = 30;

type Result<T = undefined> = (T extends undefined ? { ok: true } : { ok: true; data: T }) | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });

export interface PatientPendency extends BookingPendency {
  badge: DebtBadge | null;
}

/** O que a janela de agendar mostra quando o paciente é escolhido. Nulo = nada a dizer. */
export async function patientPendencyAction(patientId: string): Promise<PatientPendency | null> {
  const ctx = await finContext();
  if (!ctx || (await capabilityBlocked(ctx.tenantId, 'agenda'))) return null;
  if (!(await debtBlockOn(ctx.tenantId))) return null;
  const [p, badge] = await Promise.all([bookingPendency(ctx, String(patientId)), patientDebtBadge(ctx, String(patientId))]);
  return { ...p, badge };
}

/** Pede a um dono ou administrador para agendar mesmo com a pendência. */
export async function requestBookingRelease(patientId: string): Promise<Result<{ id: string }>> {
  const ctx = await finContext();
  if (!ctx) return fail('Entre de novo.');
  const bloqueio = (await writeBlocked(ctx.tenantId)) ?? (await capabilityBlocked(ctx.tenantId, 'agenda'));
  if (bloqueio) return fail(bloqueio);
  const id = String(patientId);
  if (!(await ctx.db.patient.findFirst({ where: { id }, select: { id: true } }))) return fail('Paciente não encontrado.');
  const p = await bookingPendency(ctx, id);
  if (p.need !== 'RELEASE') return fail('Este paciente não precisa de liberação para agendar.');
  // Já tem pedido esperando ou aprovado: devolve o mesmo, para o dono não ver dois iguais.
  if (p.release && p.release.status !== 'DENIED') return { ok: true, data: { id: p.release.id } };
  const r = await ctx.db.financialRelease.create({
    data: { tenantId: ctx.tenantId, kind: BOOKING_RELEASE, payload: { patientId: id }, requestedById: ctx.userId, expiresAt: new Date(Date.now() + RELEASE_MINUTES * 60_000) },
  });
  revalidatePath('/financeiro', 'layout');
  return { ok: true, data: { id: r.id } };
}

export interface DebtTitle {
  id: string;
  code: number;
  description: string;
  dueDate: Day;
  openCents: number;
  daysLate: number;
}

/** Os documentos que a regra pode exigir. Nulo quando a função não está ligada: o grupo nem aparece. */
export async function debtRuleOptions(): Promise<{ templates: { id: string; name: string }[] } | null> {
  const gate = await finRead('fin_config');
  if (!gate.ok || !(await debtBlockOn(gate.ctx.tenantId))) return null;
  return { templates: await ruleTemplates(gate.ctx.tenantId) };
}

/** O que abre ao clicar no selo. */
export async function patientDebtDetail(patientId: string): Promise<{ titles: DebtTitle[]; canCollect: boolean; collection: CollectionReadiness } | null> {
  const gate = await finRead('fin_ver');
  if (!gate.ok || !(await debtBlockOn(gate.ctx.tenantId))) return null;
  const { tenantId } = gate.ctx;
  const hoje = clinicToday() as Day;
  const [rows, collection] = await Promise.all([openTitles(tenantId, String(patientId)), collectionReadiness(tenantId, String(patientId))]);
  return {
    titles: rows
      .map((t) => ({
        id: t.id,
        code: t.code,
        description: [t.description, t.installmentTotal > 1 ? `parcela ${t.installmentNumber} de ${t.installmentTotal}` : null].filter(Boolean).join(' · ') || `Conta nº ${t.code}`,
        dueDate: dateToDay(t.dueDate) as Day,
        openCents: Math.max(0, toCents(t.amount) - toCents(t.paidAmount)),
        daysLate: Math.max(0, daysBetween(dateToDay(t.dueDate), hoje)),
      }))
      .filter((t) => t.openCents > 0),
    canCollect: gate.ctx.can('fin_receber'),
    collection,
  };
}

/** "Enviar cobrança pelo WhatsApp": manda o modelo da régua para uma conta. */
export async function sendCollectionAction(titleId: string): Promise<Result> {
  const gate = await finWrite('fin_receber');
  if (!gate.ok) return fail(gate.message);
  const { tenantId, userId, db } = gate.ctx;
  if (!(await debtBlockOn(tenantId))) return fail('Esta função ainda não está liberada para esta clínica.');
  const r = await sendManualCollection(tenantId, String(titleId), clinicToday() as Day);
  if (!r.ok) return r;
  await db.auditLog.create({ data: { tenantId, userId, action: 'COLLECTION_SENT', entity: 'FinancialTitle', entityId: String(titleId) } });
  return { ok: true };
}
