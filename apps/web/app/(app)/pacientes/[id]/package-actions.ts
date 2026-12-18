'use server';

import { revalidatePath } from 'next/cache';
import { getTenantClient, type TenantPrismaClient } from '@clinicaiq/db';
import { capabilityBlocked, hasCapability, writeBlocked } from '@/lib/access';
import { hasAestheticTools } from '@/lib/aesthetic-server';
import { dayToDate, isDay } from '@/lib/financeiro/dates';
import { currentAccess } from '@/lib/guard';
import { packageFree } from '@/lib/packages';
import { loadPackages, lockPackagesTx } from '@/lib/packages-server';
import { clinicToday } from '@/lib/tz';

/**
 * Ajustes no pacote pela ficha: lançar uma sessão feita fora da agenda (ou
 * antes do DreamClin) e mudar a validade. O resto sai da agenda sozinho.
 */

type Result = { ok: true } | { ok: false; message: string };
const no = (message: string): { ok: false; message: string } => ({ ok: false, message });

async function gate(): Promise<{ ok: true; tenantId: string; userId: string; db: TenantPrismaClient } | { ok: false; message: string }> {
  const a = await currentAccess();
  if (!a) return no('Entre de novo.');
  if (!(await hasAestheticTools(a.tenantId))) return no('Função ainda não liberada para esta clínica.');
  const bloqueio = (await writeBlocked(a.tenantId)) ?? (await capabilityBlocked(a.tenantId, 'pacientes'));
  if (bloqueio) return no(bloqueio);
  if (!(await hasCapability(a.tenantId, 'financeiro')) && !(await hasCapability(a.tenantId, 'prontuario'))) return no('Seu acesso não muda pacotes.');
  return { ok: true, tenantId: a.tenantId, userId: a.userId, db: getTenantClient(a.tenantId) };
}

export async function addManualSession(packageId: string, input: { doneOn: string; quantity: number; note?: string }): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  if (!isDay(input.doneOn) || input.doneOn > clinicToday()) return no('Confira a data da sessão.');
  const quantity = Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 60) return no('Confira quantas sessões foram feitas.');
  const p = await g.db.patientPackage.findFirst({ where: { id: packageId, cancelledAt: null }, select: { id: true, patientId: true } });
  if (!p) return no('Pacote não encontrado.');
  const erro = await g.db.$transaction(async (tx) => {
    await lockPackagesTx(tx, g.tenantId, p.patientId);
    const atual = (await loadPackages(tx, g.tenantId, { patientId: p.patientId })).find((x) => x.id === p.id);
    const livres = atual ? packageFree(atual.sessions, atual.usage) : 0;
    if (quantity > livres) return livres ? `Este pacote só tem ${livres} ${livres === 1 ? 'sessão livre' : 'sessões livres'}.` : 'Este pacote não tem mais sessão livre.';
    await tx.packageSession.create({ data: { tenantId: g.tenantId, packageId: p.id, quantity, doneOn: dayToDate(input.doneOn), note: input.note?.trim().slice(0, 200) || null, createdById: g.userId } });
    await tx.auditLog.create({ data: { tenantId: g.tenantId, userId: g.userId, action: 'PACKAGE_SESSION_ADDED', entity: 'PatientPackage', entityId: p.id, metadata: { quantity, doneOn: input.doneOn } } });
    return null;
  });
  if (erro) return no(erro);
  revalidatePath(`/pacientes/${p.patientId}`);
  return { ok: true };
}

export async function removeManualSession(sessionId: string): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  const s = await g.db.packageSession.findFirst({ where: { id: sessionId }, select: { id: true, packageId: true, quantity: true, package: { select: { patientId: true } } } });
  if (!s) return no('Sessão não encontrada. Atualize a página.');
  await g.db.packageSession.deleteMany({ where: { id: s.id } });
  await g.db.auditLog.create({ data: { tenantId: g.tenantId, userId: g.userId, action: 'PACKAGE_SESSION_REMOVED', entity: 'PatientPackage', entityId: s.packageId, metadata: { quantity: s.quantity } } });
  revalidatePath(`/pacientes/${s.package.patientId}`);
  return { ok: true };
}

/** Muda a validade; em branco, o pacote não vence. */
export async function updatePackageExpiry(packageId: string, expiresOn: string | null): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  if (expiresOn && !isDay(expiresOn)) return no('Confira a data.');
  const p = await g.db.patientPackage.findFirst({ where: { id: packageId, cancelledAt: null }, select: { id: true, patientId: true, boughtOn: true, expiresOn: true } });
  if (!p) return no('Pacote não encontrado.');
  if (expiresOn && dayToDate(expiresOn) < p.boughtOn) return no('A validade não pode ser antes da compra.');
  await g.db.patientPackage.updateMany({ where: { id: p.id }, data: { expiresOn: expiresOn ? dayToDate(expiresOn) : null } });
  await g.db.auditLog.create({ data: { tenantId: g.tenantId, userId: g.userId, action: 'PACKAGE_EXPIRY_CHANGED', entity: 'PatientPackage', entityId: p.id, metadata: { before: p.expiresOn?.toISOString().slice(0, 10) ?? null, after: expiresOn } } });
  revalidatePath(`/pacientes/${p.patientId}`);
  return { ok: true };
}
