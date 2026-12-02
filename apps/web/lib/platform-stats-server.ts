import 'server-only';

import { prisma } from '@clinicaiq/db';
import { summarize, viewClinic, type ClinicRow, type ClinicView, type Summary } from './platform-stats';

const DAY_MS = 86_400_000;

/**
 * Lê as clínicas e os números de uso de todas elas, para o painel do DreamClin.
 *
 * Usa o `prisma` sem tenant de propósito: este painel é o único lugar que olha
 * para todas as clínicas de uma vez, e por isso só traz contagens e datas —
 * nenhum dado de paciente, lead ou conversa sai daqui.
 */
export async function loadPlatformOverview(now: Date = new Date()): Promise<{ clinics: ClinicView[]; summary: Summary }> {
  const desde30 = new Date(now.getTime() - 30 * DAY_MS);

  const [tenants, users, patients, appointments30d, leads, whatsapp, ultimaAuditoria, ultimaConsulta, ultimoLead] =
    await Promise.all([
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
    ]);

  const contagem = (rows: { tenantId: string; _count: { _all: number } }[]) =>
    new Map(rows.map((r) => [r.tenantId, r._count._all]));
  const usuariosPor = contagem(users);
  const pacientesPor = contagem(patients);
  const consultasPor = contagem(appointments30d);
  const leadsPor = contagem(leads);
  const comWhatsapp = new Set(whatsapp.map((w) => w.tenantId));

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
    };
    return viewClinic(row, now);
  });

  return { clinics, summary: summarize(clinics, now) };
}
