'use server';

import { auth } from '@clerk/nextjs/server';
import { prisma, getTenantClient, decrypt } from '@clinicaiq/db';
import { redirect } from 'next/navigation';
import { z } from '@/lib/zod';
import { clinicToday } from '@/lib/tz';
import { revalidatePath } from 'next/cache';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { refreshAgendaTemplates } from '@/lib/agenda-templates-sync';
import { campaignDelivery, campaignRoom, createCampaign, DAILY_LIMIT } from '@/lib/campaigns';
import { campaignTexts, submitClinicTemplate, type ClinicSubmit } from '@/lib/clinic-templates-sync';
import { activeCloudAccount } from '@/lib/cloud-account';
import { clinicTemplatesEnabled } from '@/lib/feature-flags';

async function requireTenant() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  const tenant = await prisma.tenant.findFirst({
    where: { users: { some: { clerkUserId: userId, active: true } } },
    select: { id: true, users: { where: { clerkUserId: userId }, select: { id: true }, take: 1 } },
  });
  if (!tenant) redirect('/onboarding');
  return { tenantId: tenant.id, userId: tenant.users[0]?.id ?? null };
}

function masterKey(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error('ENCRYPTION_MASTER_KEY not set');
  return key;
}

/** Phones are encrypted at rest; a patient we can't decrypt simply can't be messaged. */
function safePhone(ciphertext: string | null, tenantId: string): string | null {
  if (!ciphertext) return null;
  try {
    const digits = decrypt(ciphertext, masterKey(), tenantId).replace(/\D/g, '');
    return digits.length >= 10 ? digits : null;
  } catch {
    return null;
  }
}

// ─── Audience ────────────────────────────────────────────────────────────────

export type AudienceFilter =
  | 'todos'
  | 'aniversariantes'
  | 'inativos'
  | 'sem-retorno'
  | 'procedimento';

export interface AudiencePatient {
  id: string;
  name: string;
  /** Last 4 digits only — enough to recognise, without spreading PII around. */
  phoneHint: string;
  lastVisit: Date | null;
  optOut: boolean;
}

export interface AudienceResult {
  patients: AudiencePatient[];
  /** Patients skipped because they opted out, have no usable phone, or never
   *  authorised promotional messages. */
  skipped: { optOut: number; noPhone: number; semAceite: number };
  procedures: { id: string; name: string }[];
}

/**
 * Builds the list a campaign can target. Filters mirror how a clinic actually
 * thinks about its base: everyone, this month's birthdays, people who stopped
 * coming, or who had a given procedure.
 */
export async function getAudience(
  filter: AudienceFilter,
  procedureId?: string,
): Promise<AudienceResult> {
  const { tenantId } = await requireTenant();
  if (await capabilityBlocked(tenantId, 'campanhas')) return { patients: [], skipped: { optOut: 0, noPhone: 0, semAceite: 0 }, procedures: [] };
  const db = getTenantClient(tenantId);

  const today = clinicToday();
  const month = Number(today.slice(5, 7));
  const sixMonthsAgo = new Date(Date.now() - 182 * 86400000);

  const procedures = await db.procedure.findMany({
    where: { active: true, deletedAt: null },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });

  const patients = await db.patient.findMany({
    where: {
      active: true,
      deletedAt: null,
      ...(filter === 'procedimento' && procedureId
        ? { appointments: { some: { procedureId, status: 'ATTENDED' } } }
        : {}),
    },
    select: {
      id: true,
      name: true,
      phoneEncrypted: true,
      birthDate: true,
      whatsappOptOut: true,
      marketingConsentAt: true,
      appointments: {
        where: { status: 'ATTENDED' },
        orderBy: { startTime: 'desc' },
        take: 1,
        select: { startTime: true },
      },
    },
    orderBy: { name: 'asc' },
    take: 3000,
  });

  let optOut = 0;
  let noPhone = 0;
  /**
   * Cadastrado antes de existir o aceite de campanha, ou nunca autorizou.
   *
   * Contado à parte do opt-out porque a saída é outra: quem pediu para parar não deve
   * ser reabordado, e estes só precisam ser perguntados uma vez, no balcão.
   */
  let semAceite = 0;
  const result: AudiencePatient[] = [];

  for (const p of patients) {
    const lastVisit = p.appointments[0]?.startTime ?? null;

    if (filter === 'aniversariantes') {
      if (!p.birthDate || p.birthDate.getUTCMonth() + 1 !== month) continue;
    }
    if (filter === 'inativos' || filter === 'sem-retorno') {
      // "Stopped coming": no attended visit at all, or none in the last 6 months.
      if (lastVisit && lastVisit > sixMonthsAgo) continue;
    }

    const phone = safePhone(p.phoneEncrypted, tenantId);
    if (!phone) {
      noPhone += 1;
      continue;
    }
    if (p.whatsappOptOut) {
      optOut += 1;
      continue;
    }
    // O aceite do cadastro cobre tratar o paciente e guardar o prontuário, não
    // receber promoção. Sem autorização específica, fora da campanha — pela lei
    // e porque mensagem não pedida é o que faz o número da clínica ser
    // denunciado e derrubado.
    if (!p.marketingConsentAt) {
      semAceite += 1;
      continue;
    }

    result.push({
      id: p.id,
      name: p.name,
      phoneHint: `••••${phone.slice(-4)}`,
      lastVisit,
      optOut: false,
    });
  }

  return { patients: result, skipped: { optOut, noPhone, semAceite }, procedures };
}

// ─── Textos aprovados pela Meta ──────────────────────────────────────────────

export async function submitCampaignText(text: string): Promise<ClinicSubmit> {
  const { tenantId, userId } = await requireTenant();
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'campanhas'));
  if (bloqueio) return { ok: false, message: bloqueio };
  if (!(await clinicTemplatesEnabled(tenantId))) return { ok: false, message: 'O envio de campanhas pelo WhatsApp oficial chega em breve.' };
  const r = await submitClinicTemplate(tenantId, 'CAMPAIGN', String(text).slice(0, 1000));
  if (!r.ok) return r;
  await getTenantClient(tenantId).auditLog.create({
    data: { tenantId, userId, action: 'TEMPLATE_SUBMIT', entity: 'MessageTemplate', entityId: 'CAMPAIGN', metadata: { mandado: r.submitted } },
  });
  revalidatePath('/campanhas');
  return r;
}

// ─── Create + send ───────────────────────────────────────────────────────────

const campaignSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome à campanha.').max(80),
  templateId: z.string().min(1, 'Escolha o texto da campanha.'),
  patientIds: z.array(z.string().min(1)).min(1, 'Selecione ao menos um paciente.').max(3000),
});

export type CampaignFormState =
  | { success: true; campaignId: string; queued: number }
  | { success: false; error: string };

export async function createAndSendCampaign(input: {
  name: string;
  templateId: string;
  patientIds: string[];
}): Promise<CampaignFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, error: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'campanhas');
  if (semAcesso) return { success: false, error: semAcesso };

  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Dados inválidos.' };
  }
  const r = await createCampaign(tenantId, userId, parsed.data);
  if (!r.ok) return { success: false, error: r.message };
  revalidatePath('/campanhas');
  return { success: true, campaignId: r.campaignId, queued: r.queued };
}

// ─── History ─────────────────────────────────────────────────────────────────

export async function listCampaigns() {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);

  const enabled = await clinicTemplatesEnabled(tenantId);
  const connected = enabled && Boolean(await activeCloudAccount(tenantId));
  if (connected) await refreshAgendaTemplates(tenantId).catch(() => undefined);

  const [campaigns, optedOut, sentToday, room, texts] = await Promise.all([
    db.campaign.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, name: true, message: true, status: true, total: true, sent: true, failed: true, createdAt: true, finishedAt: true },
    }),
    db.patient.count({ where: { whatsappOptOut: true } }),
    db.campaignRecipient.count({ where: { status: { in: ['SENT', 'DELIVERED', 'READ'] }, sentAt: { gte: new Date(Date.now() - 86400000) } } }),
    campaignRoom(tenantId),
    connected ? campaignTexts(tenantId) : [],
  ]);
  const entrega = await campaignDelivery(tenantId, campaigns.map((c) => c.id));

  return {
    // O texto como a clínica escreveu, e não com {{1}}.
    campaigns: campaigns.map((c) => ({ ...c, message: texts.find((t) => t.body === c.message)?.text ?? c.message, ...(entrega.get(c.id) ?? { delivered: 0, refused: 0, reason: null }) })),
    /** A novidade está liberada para esta clínica. */
    enabled,
    /** Dá para mandar agora: liberada e com a API oficial ligada. */
    connected,
    texts,
    optedOut,
    sentToday,
    room,
    dailyLimit: DAILY_LIMIT,
  };
}
