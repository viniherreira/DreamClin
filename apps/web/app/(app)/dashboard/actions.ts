'use server';

import { auth } from '@clerk/nextjs/server';
import { prisma, getTenantClient } from '@clinicaiq/db';
import { redirect } from 'next/navigation';
import { subDays, format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { hasCapability } from '@/lib/access';
import { hasAestheticTools } from '@/lib/aesthetic-server';
import { clinicToday, wallClockTime } from '@/lib/tz';
import { getWhatsAppHealth, type WhatsAppHealth } from '@/lib/whatsapp';

async function requireTenant() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  const tenant = await prisma.tenant.findFirst({
    where: { users: { some: { clerkUserId: userId, active: true } } },
    select: { id: true },
  });
  if (!tenant) redirect('/onboarding');
  return { tenantId: tenant.id };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;

/** First-run counts used by the getting-started checklist. */
export async function getSetupStatus() {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);
  const estetica = (await hasAestheticTools(tenantId)) && (await hasCapability(tenantId, 'prontuario'));
  const [professionals, procedures, priced, appointments, quotes, lots] = await Promise.all([
    db.professional.count(),
    db.procedure.count({ where: { deletedAt: null } }),
    // O catálogo inicial nasce sem preço: cadastrar não basta, falta o valor.
    db.procedure.count({ where: { deletedAt: null, basePrice: { gt: 0 } } }),
    db.appointment.count(),
    db.quote.count(),
    estetica ? db.productLot.count() : null,
  ]);
  /** `lots` nulo: a clínica não usa produtos e lotes (ou a pessoa não vê). */
  return { professionals, procedures, priced, appointments, quotes, lots };
}

/**
 * O WhatsApp da clínica, só quando ele está ligado e parou de mandar. Quem ainda
 * não conectou já vê o convite na agenda; aqui seria insistência.
 */
export async function getWhatsAppTrouble(): Promise<WhatsAppHealth | null> {
  const { tenantId } = await requireTenant();
  const saude = await getWhatsAppHealth(tenantId).catch(() => null);
  return saude?.paired && saude.problem ? saude : null;
}

export async function getDashboardData() {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);

  const now = new Date();
  const today = clinicToday(); // YYYY-MM-DD in the clinic timezone
  const todayStart = new Date(`${today}T00:00:00.000Z`);
  const todayEnd = new Date(`${today}T23:59:59.999Z`);
  const weekStart = new Date(todayStart.getTime() - 6 * 86400000);
  const monthStart = subDays(now, 30);

  // Month-to-date window, in clinic dates, for the cash block.
  const monthFrom = `${today.slice(0, 7)}-01`;
  const monthPayStart = new Date(`${monthFrom}T00:00:00.000Z`);

  const [todayAppointments, weekAppointments, quotes, monthPayments, openQuotes] = await Promise.all([
    db.appointment.findMany({
      where: { startTime: { gte: todayStart, lte: todayEnd } },
      orderBy: { startTime: 'asc' },
      select: {
        id: true,
        status: true,
        startTime: true,
        endTime: true,
        patient: { select: { id: true, name: true } },
        professional: { select: { name: true, color: true } },
        procedure: { select: { name: true } },
      },
    }),
    db.appointment.findMany({
      where: { startTime: { gte: weekStart, lte: todayEnd } },
      select: { startTime: true, status: true },
    }),
    db.quote.findMany({
      where: { createdAt: { gte: monthStart } },
      select: { status: true, total: true },
    }),
    db.payment.findMany({
      where: { paidAt: { gte: monthPayStart, lte: todayEnd } },
      select: { amount: true },
    }),
    db.quote.findMany({
      where: { status: 'ACCEPTED' },
      select: { total: true, validUntil: true, payments: { select: { amount: true } } },
    }),
  ]);

  // ── Today's counts ──────────────────────────────────────────────
  const ACTIVE = ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED', 'ATTENDED', 'MISSED'];
  const active = todayAppointments.filter((a) => ACTIVE.includes(a.status));
  const confirmed = todayAppointments.filter((a) => a.status === 'CONFIRMED' || a.status === 'ATTENDED').length;
  const counts = {
    total: active.length,
    confirmed,
    toConfirm: todayAppointments.filter((a) => a.status === 'SCHEDULED' || a.status === 'RESCHEDULED').length,
    attended: todayAppointments.filter((a) => a.status === 'ATTENDED').length,
    missed: todayAppointments.filter((a) => a.status === 'MISSED').length,
    confirmedPct: active.length ? Math.round((confirmed / active.length) * 100) : 0,
  };

  // ── 7-day series ────────────────────────────────────────────────
  const series = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(todayStart.getTime() - (6 - i) * 86400000);
    const key = d.toISOString().slice(0, 10);
    const dayAppts = weekAppointments.filter(
      (a) => new Date(a.startTime).toISOString().slice(0, 10) === key && a.status !== 'CANCELLED',
    );
    return {
      label: format(new Date(`${key}T12:00:00.000Z`), 'EEEEEE', { locale: ptBR }).replace('.', ''),
      total: dayAppts.length,
      confirmed: dayAppts.filter((a) => a.status === 'CONFIRMED' || a.status === 'ATTENDED').length,
      isToday: key === today,
    };
  });

  // ── Quotes (30 days) ────────────────────────────────────────────
  const sentLike = ['SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED'];
  const sent = quotes.filter((q) => sentLike.includes(q.status)).length;
  const accepted = quotes.filter((q) => q.status === 'ACCEPTED');
  const quoteStats = {
    sent,
    accepted: accepted.length,
    conversion: sent ? Math.round((accepted.length / sent) * 100) : 0,
    acceptedValue: accepted.reduce((sum, q) => sum + Number(q.total), 0),
  };

  // ── Cash (month to date) ────────────────────────────────────────
  // Same definitions as /financeiro: "recebido" from Payment rows, "a receber"
  // and "vencido" from accepted quotes with an open balance.
  const receivedMonth = monthPayments.reduce((s, p) => s + Number(p.amount), 0);
  let outstanding = 0;
  let overdue = 0;
  for (const q of openQuotes) {
    const paid = q.payments.reduce((s, p) => s + Number(p.amount), 0);
    const balance = Number(q.total) - paid;
    if (balance > 0.005) {
      outstanding += balance;
      if (q.validUntil < now) overdue += balance;
    }
  }
  const finance = { receivedMonth, outstanding, overdue, monthFrom, monthTo: today };

  return {
    today: todayAppointments.map((a) => ({
      id: a.id,
      status: a.status,
      time: wallClockTime(a.startTime),
      patient: a.patient.name,
      patientId: a.patient.id,
      professional: a.professional.name,
      professionalColor: a.professional.color,
      procedure: a.procedure?.name ?? null,
    })),
    counts,
    series,
    quoteStats,
    finance,
    todayIso: today,
    dateLabel: format(new Date(`${today}T12:00:00.000Z`), "EEEE, d 'de' MMMM", { locale: ptBR }),
  };
}
