import 'server-only';

import { prisma } from '@clinicaiq/db';
import { requirePlatformAdmin } from './platform-admin-server';
import { summarize, viewClinic, type ClinicRow, type ClinicView, type Summary } from './platform-stats';

const DAY_MS = 86_400_000;

/**
 * Lê as clínicas e os números de uso de todas elas, para o painel do DreamClin.
 *
 * Usa o `prisma` sem tenant de propósito: este painel é o único lugar que olha
 * para todas as clínicas de uma vez, e por isso só traz contagens e datas —
 * nenhum dado de paciente, lead ou conversa sai daqui.
 */
export interface OverdueCharge {
  id: string;
  tenantId: string;
  clinicName: string;
  amountCents: number;
  dueDate: Date;
  daysLate: number;
  invoiceUrl: string | null;
}

export interface BillingOverview {
  overdue: OverdueCharge[];
  overdueCents: number;
  /** Faturas pagas desde o dia 1 do mês, no fuso de Brasília. */
  receivedThisMonthCents: number;
  receivedThisMonthCount: number;
  /** Assinaturas canceladas desde o dia 1 do mês. */
  cancelledThisMonth: { tenantId: string; clinicName: string; cancelledAt: Date }[];
}

/** Dia 1 do mês corrente em Brasília (UTC-3), como instante. */
export function monthStartBR(now: Date): Date {
  const br = new Date(now.getTime() - 3 * 3_600_000);
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), 1, 3));
}

export async function loadPlatformOverview(
  now: Date = new Date(),
): Promise<{ clinics: ClinicView[]; summary: Summary; billing: BillingOverview }> {
  // A leitura de todas as clínicas confere o admin por conta própria: nenhum
  // caminho de tela chega a estes dados sem passar por aqui.
  await requirePlatformAdmin();
  const desde30 = new Date(now.getTime() - 30 * DAY_MS);
  const inicioMes = monthStartBR(now);

  const [
    tenants,
    users,
    patients,
    appointments30d,
    leads,
    whatsapp,
    ultimaAuditoria,
    ultimaConsulta,
    ultimoLead,
    profissionais,
    pagas,
    atrasadas,
    recebidas,
    canceladas,
  ] = await Promise.all([
      prisma.tenant.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          city: true,
          state: true,
          createdAt: true,
          subscription: {
            select: {
              tier: true,
              status: true,
              trialEndsAt: true,
              currentPeriodEnd: true,
              graceEndsAt: true,
              cancelledAt: true,
              complimentary: true,
              asaasSubscriptionId: true,
              clinicEnabled: true,
              crmEnabled: true,
              billedValueCents: true,
              termMonths: true,
              plan: {
                select: {
                  name: true,
                  monthlyPriceCents: true,
                  crmPackagePriceCents: true,
                  crmOnlyPriceCents: true,
                  crmIncludedSeats: true,
                  crmSeatPriceCents: true,
                },
              },
            },
          },
        },
      }),
      prisma.user.groupBy({ by: ['tenantId'], where: { active: true }, _count: { _all: true } }),
      prisma.patient.groupBy({ by: ['tenantId'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.appointment.groupBy({ by: ['tenantId'], where: { createdAt: { gte: desde30 } }, _count: { _all: true } }),
      prisma.lead.groupBy({ by: ['tenantId'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.whatsAppCloudAccount.findMany({
        where: { active: true, status: 'CONNECTED' },
        select: { tenantId: true },
      }),
      // "Última atividade": o mais recente entre o registro de auditoria, uma
      // consulta marcada e um lead criado. Cobre a agenda, o CRM e as configurações.
      prisma.auditLog.groupBy({ by: ['tenantId'], _max: { createdAt: true } }),
      prisma.appointment.groupBy({ by: ['tenantId'], _max: { createdAt: true } }),
      prisma.lead.groupBy({ by: ['tenantId'], _max: { createdAt: true } }),
      prisma.professional.groupBy({ by: ['tenantId'], where: { active: true }, _count: { _all: true } }),
      prisma.charge.groupBy({ by: ['tenantId'], where: { status: 'PAID' }, _count: { _all: true } }),
      // Atrasada: marcada assim pelo Asaas, ou pendente com o vencimento já passado.
      prisma.charge.findMany({
        where: {
          OR: [{ status: 'OVERDUE' }, { status: 'PENDING', dueDate: { lt: now } }],
          subscription: { complimentary: false },
        },
        orderBy: { dueDate: 'asc' },
        select: { id: true, tenantId: true, amountCents: true, dueDate: true, invoiceUrl: true },
      }),
      prisma.charge.aggregate({
        where: { status: 'PAID', paidAt: { gte: inicioMes } },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      prisma.subscription.findMany({
        where: { cancelledAt: { gte: inicioMes } },
        orderBy: { cancelledAt: 'desc' },
        select: { tenantId: true, cancelledAt: true },
      }),
    ]);

  const contagem = (rows: { tenantId: string; _count: { _all: number } }[]) =>
    new Map(rows.map((r) => [r.tenantId, r._count._all]));
  const usuariosPor = contagem(users);
  const pacientesPor = contagem(patients);
  const consultasPor = contagem(appointments30d);
  const leadsPor = contagem(leads);
  const comWhatsapp = new Set(whatsapp.map((w) => w.tenantId));
  const profissionaisPor = contagem(profissionais);
  const jaPagou = new Set(pagas.map((p) => p.tenantId));
  const comConsulta = new Set(ultimaConsulta.map((r) => r.tenantId));

  const ultima = new Map<string, Date>();
  for (const rows of [ultimaAuditoria, ultimaConsulta, ultimoLead]) {
    for (const r of rows) {
      const d = r._max.createdAt;
      if (!d) continue;
      const atual = ultima.get(r.tenantId);
      if (!atual || d > atual) ultima.set(r.tenantId, d);
    }
  }

  const clinics = tenants.map((t) => {
    const row: ClinicRow = {
      id: t.id,
      name: t.name,
      city: t.city,
      state: t.state,
      createdAt: t.createdAt,
      subscription: t.subscription,
      activeUsers: usuariosPor.get(t.id) ?? 0,
      patients: pacientesPor.get(t.id) ?? 0,
      appointments30d: consultasPor.get(t.id) ?? 0,
      leads: leadsPor.get(t.id) ?? 0,
      whatsappConnected: comWhatsapp.has(t.id),
      lastActivityAt: ultima.get(t.id) ?? null,
      professionals: profissionaisPor.get(t.id) ?? 0,
      hasAppointment: comConsulta.has(t.id),
      everPaid: jaPagou.has(t.id),
    };
    return viewClinic(row, now);
  });

  const nome = new Map(tenants.map((t) => [t.id, t.name]));
  const overdue: OverdueCharge[] = atrasadas.map((c) => ({
    ...c,
    clinicName: nome.get(c.tenantId) ?? '—',
    daysLate: Math.max(0, Math.floor((now.getTime() - c.dueDate.getTime()) / DAY_MS)),
  }));
  const billing: BillingOverview = {
    overdue,
    overdueCents: overdue.reduce((t, c) => t + c.amountCents, 0),
    receivedThisMonthCents: recebidas._sum.amountCents ?? 0,
    receivedThisMonthCount: recebidas._count._all,
    cancelledThisMonth: canceladas.flatMap((c) =>
      c.cancelledAt ? [{ tenantId: c.tenantId, clinicName: nome.get(c.tenantId) ?? '—', cancelledAt: c.cancelledAt }] : [],
    ),
  };

  return { clinics, summary: summarize(clinics, now), billing };
}
