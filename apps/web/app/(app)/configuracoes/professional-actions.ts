'use server';

import { prisma, getTenantClient } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { z } from '@/lib/zod';
import { PROFESSIONAL_PALETTE } from './_components/constants';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { formatRegistration, KEEP_COUNCIL, readCouncil } from '@/lib/segment';
import { requireOwner } from './owner';

export type ProfessionalFormState =
  | { success: true; professionalId: string }
  | { success: false; errors: Record<string, string[]>; message?: string };

const professionalSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter ao menos 2 caracteres').max(100),
  specialty: z.string().trim().max(80).optional().or(z.literal('')),
  council: z.string().trim().max(20).optional().or(z.literal('')),
  councilOther: z.string().trim().max(20).optional().or(z.literal('')),
  councilNumber: z.string().trim().max(20).optional().or(z.literal('')),
  councilUf: z.string().trim().max(2).optional().or(z.literal('')),
  // Vazio = sem comissão. Aceita vírgula: "35,5".
  commissionPercent: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v.replace(',', '.')) : null))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 100), 'Comissão entre 0 e 100%'),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida'),
});

/** Os campos do conselho prontos para gravar: o texto impresso sai dos três. */
function councilData(d: z.infer<typeof professionalSchema>) {
  const r = readCouncil(d);
  if (!r.ok) return { ok: false as const, errors: { [r.field]: [r.message] } };
  const vazio = { council: null, councilNumber: null, councilUf: null, registration: null };
  return { ok: true as const, data: r.value ? { ...r.value, registration: formatRegistration(r.value) } : vazio };
}

// ─── Professionals ─────────────────────────────────────────────────────────────

export async function listProfessionals() {
  const { tenantId } = await requireOwner();
  const db = getTenantClient(tenantId);
  const rows = await db.professional.findMany({
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      specialty: true,
      registration: true,
      council: true,
      councilNumber: true,
      councilUf: true,
      color: true,
      commissionPercent: true,
      active: true,
      _count: { select: { appointments: true } },
    },
  });
  // Decimal não atravessa para o navegador: vira número.
  return rows.map((r) => ({ ...r, commissionPercent: r.commissionPercent != null ? Number(r.commissionPercent) : null }));
}

/** Picks the first palette color not yet used by an active professional, so new
 *  professionals get a distinct color out of the box. */
async function nextAvailableColor(tenantId: string): Promise<string> {
  const used = new Set(
    (
      await prisma.professional.findMany({
        where: { tenantId, color: { not: null } },
        select: { color: true },
      })
    ).map((p) => p.color),
  );
  return PROFESSIONAL_PALETTE.find((c) => !used.has(c)) ?? PROFESSIONAL_PALETTE[0];
}

export async function suggestColor(): Promise<string> {
  const { tenantId } = await requireOwner();
  return nextAvailableColor(tenantId);
}

export async function createProfessional(
  _prev: ProfessionalFormState | null,
  formData: FormData,
): Promise<ProfessionalFormState> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const parsed = professionalSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const { name, specialty, color, commissionPercent } = parsed.data;
  const conselho = councilData(parsed.data);
  if (!conselho.ok) return { success: false, errors: conselho.errors };

  const professional = await prisma.professional.create({
    data: { tenantId, name, specialty: specialty || null, ...conselho.data, color, commissionPercent },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'CREATE', entity: 'Professional', entityId: professional.id },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/agenda');
  return { success: true, professionalId: professional.id };
}

export async function updateProfessional(
  id: string,
  _prev: ProfessionalFormState | null,
  formData: FormData,
): Promise<ProfessionalFormState> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const parsed = professionalSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const { name, specialty, color, commissionPercent } = parsed.data;
  // Registro escrito à mão antes dos três campos: fica como está se a clínica escolher manter.
  const manter = parsed.data.council === KEEP_COUNCIL;
  const conselho = manter ? null : councilData(parsed.data);
  if (conselho && !conselho.ok) return { success: false, errors: conselho.errors };

  await prisma.professional.update({
    where: { id, tenantId },
    data: { name, specialty: specialty || null, ...(conselho?.data ?? {}), color, commissionPercent },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE', entity: 'Professional', entityId: id },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/agenda');
  return { success: true, professionalId: id };
}

export async function toggleProfessionalActive(id: string) {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return;
  const professional = await prisma.professional.findFirst({
    where: { id, tenantId },
    select: { active: true },
  });
  if (!professional) return;

  await prisma.professional.update({
    where: { id, tenantId },
    data: { active: !professional.active },
  });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: professional.active ? 'DEACTIVATE' : 'ACTIVATE',
      entity: 'Professional',
      entityId: id,
    },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/agenda');
}

// ─── Professional working hours ────────────────────────────────────────────────

export interface ProfessionalDay {
  dayOfWeek: number; // 0..6 Sunday..Saturday
  work: boolean;
  start: string;
  end: string;
  lunchStart: string;
  lunchEnd: string;
  /** Unidade em que atende nesse dia; '' = a principal. */
  unitId: string;
}

const HHMM = /^\d{2}:\d{2}$/;

/** Reads the saved weekly schedule for a professional as a full 7-day array
 *  (unset days come back as `work: false`), ready for the editor. */
export async function getProfessionalSchedule(professionalId: string): Promise<ProfessionalDay[]> {
  const { tenantId } = await requireOwner();
  // Ensure the professional belongs to the tenant before exposing anything.
  const prof = await prisma.professional.findFirst({
    where: { id: professionalId, tenantId },
    select: { id: true },
  });
  if (!prof) return [];

  const rows = await prisma.professionalSchedule.findMany({
    where: { professionalId },
  });
  const byDay = new Map(rows.map((r) => [r.dayOfWeek, r]));

  return Array.from({ length: 7 }, (_, dayOfWeek) => {
    const r = byDay.get(dayOfWeek);
    return {
      dayOfWeek,
      work: !!r,
      start: r?.startTime ?? '08:00',
      end: r?.endTime ?? '18:00',
      lunchStart: r?.lunchStart ?? '',
      lunchEnd: r?.lunchEnd ?? '',
      unitId: r?.unitId ?? '',
    };
  });
}

/** Replaces a professional's weekly schedule: upserts working days, removes the
 *  rest. Empty result ⇒ the agenda falls back to the clinic business hours. */
export async function updateProfessionalSchedule(
  professionalId: string,
  days: ProfessionalDay[],
): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  const prof = await prisma.professional.findFirst({
    where: { id: professionalId, tenantId },
    select: { id: true },
  });
  if (!prof) return { ok: false, message: 'Profissional não encontrado.' };

  if (!Array.isArray(days)) return { ok: false, message: 'Dados inválidos.' };

  for (const d of days) {
    if (!d.work) continue;
    if (!HHMM.test(d.start) || !HHMM.test(d.end) || d.end <= d.start) {
      return { ok: false, message: 'Horário de atendimento inválido.' };
    }
    const hasLunch = d.lunchStart && d.lunchEnd;
    if (hasLunch && (!HHMM.test(d.lunchStart) || !HHMM.test(d.lunchEnd) || d.lunchEnd <= d.lunchStart)) {
      return { ok: false, message: 'Horário de almoço inválido.' };
    }
  }

  const working = days.filter((d) => d.work && d.dayOfWeek >= 0 && d.dayOfWeek <= 6);
  const unidades = [...new Set(working.map((d) => d.unitId).filter(Boolean))];
  if (unidades.length && (await prisma.clinicUnit.count({ where: { tenantId, id: { in: unidades } } })) !== unidades.length) {
    return { ok: false, message: 'Unidade não encontrada.' };
  }
  const workingDayNumbers = working.map((d) => d.dayOfWeek);

  await prisma.$transaction([
    prisma.professionalSchedule.deleteMany({
      where: { professionalId, dayOfWeek: { notIn: workingDayNumbers.length ? workingDayNumbers : [-1] } },
    }),
    ...working.map((d) =>
      prisma.professionalSchedule.upsert({
        where: { professionalId_dayOfWeek: { professionalId, dayOfWeek: d.dayOfWeek } },
        create: {
          professionalId,
          dayOfWeek: d.dayOfWeek,
          startTime: d.start,
          endTime: d.end,
          lunchStart: d.lunchStart || null,
          lunchEnd: d.lunchEnd || null,
          unitId: d.unitId || null,
        },
        update: {
          startTime: d.start,
          endTime: d.end,
          lunchStart: d.lunchStart || null,
          lunchEnd: d.lunchEnd || null,
          unitId: d.unitId || null,
        },
      }),
    ),
  ]);

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE_SCHEDULE', entity: 'Professional', entityId: professionalId },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/agenda');
  return { ok: true };
}

export async function deleteProfessional(
  id: string,
): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  const count = await prisma.appointment.count({ where: { tenantId, professionalId: id } });
  if (count > 0) {
    return {
      ok: false,
      message: 'Este profissional tem agendamentos. Desative-o em vez de excluir.',
    };
  }

  if (await prisma.prostheticOrder.count({ where: { tenantId, professionalId: id } })) {
    return { ok: false, message: 'Este profissional tem pedidos de prótese. Desative-o em vez de excluir.' };
  }

  await prisma.professional.delete({ where: { id, tenantId } });
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'DELETE', entity: 'Professional', entityId: id },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/agenda');
  return { ok: true };
}
