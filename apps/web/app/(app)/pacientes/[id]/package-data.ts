import 'server-only';

import { getTenantClient, prisma } from '@clinicaiq/db';
import { dateToDay } from '@/lib/financeiro/dates';
import { nextSessionDay, packageDone, packageFree, packageRemaining } from '@/lib/packages';
import { loadPackages } from '@/lib/packages-server';
import { clinicToday } from '@/lib/tz';

/** Os pacotes do paciente para a ficha: uso, validade e cada sessão (da agenda e lançada à mão). */
export async function loadPackageSection(tenantId: string, patientId: string) {
  const db = getTenantClient(tenantId);
  const pacotes = await loadPackages(db, tenantId, { patientId });
  if (!pacotes.length) return [];
  const [itens, manuais, orcamentos] = await Promise.all([
    db.appointmentItem.findMany({
      where: { quoteItemId: { in: pacotes.map((p) => p.quoteItemId) } },
      orderBy: { appointment: { startTime: 'desc' } },
      select: { id: true, quoteItemId: true, quantity: true, appointment: { select: { startTime: true, status: true, professional: { select: { name: true } } } } },
    }),
    db.packageSession.findMany({ where: { packageId: { in: pacotes.map((p) => p.id) } }, orderBy: { doneOn: 'desc' }, select: { id: true, packageId: true, quantity: true, doneOn: true, note: true } }),
    prisma.quote.findMany({ where: { tenantId, id: { in: pacotes.map((p) => p.quoteId) } }, select: { id: true, number: true } }),
  ]);
  const numero = new Map(orcamentos.map((q) => [q.id, q.number]));
  const hoje = clinicToday();
  return pacotes
    .map((p) => ({
      id: p.id,
      name: p.name,
      state: p.state,
      sessions: p.sessions,
      done: packageDone(p.usage),
      missed: p.usage.missed,
      scheduled: p.usage.scheduled,
      remaining: packageRemaining(p.sessions, p.usage),
      free: packageFree(p.sessions, p.usage),
      boughtOn: p.boughtOn,
      expiresOn: p.expiresOn,
      intervalDays: p.intervalDays,
      suggested: nextSessionDay(p.lastSession, p.intervalDays, hoje),
      missConsumes: p.missConsumes,
      quoteId: p.quoteId,
      quoteLabel: numero.has(p.quoteId) ? `ORC-${String(numero.get(p.quoteId)).padStart(4, '0')}` : null,
      history: itens
        .filter((i) => i.quoteItemId === p.quoteItemId && i.appointment.status !== 'CANCELLED')
        .map((i) => ({ id: i.id, at: i.appointment.startTime.toISOString(), status: i.appointment.status, quantity: i.quantity, professional: i.appointment.professional.name })),
      manual: manuais.filter((m) => m.packageId === p.id).map((m) => ({ id: m.id, day: dateToDay(m.doneOn), quantity: m.quantity, note: m.note })),
    }))
    .sort((a, b) => Number(a.state === 'DONE') - Number(b.state === 'DONE') || b.boughtOn.localeCompare(a.boughtOn));
}

export type PackageRow = Awaited<ReturnType<typeof loadPackageSection>>[number];
