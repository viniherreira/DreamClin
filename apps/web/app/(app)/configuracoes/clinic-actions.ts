'use server';

import { prisma, getTenantClient } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { z } from '@/lib/zod';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { composeAddress } from '@/lib/address';
import { readOnlineBooking, type OnlineBookingSettings } from '@/lib/availability';
import { documentError, formatDocument, onlyDigits } from '@/lib/document';
import { clinicTypeEnabled } from '@/lib/feature-flags';
import { parseSegment, SEGMENTS, type Segment } from '@/lib/segment';
import { requireOwner } from './owner';

export type ClinicFormState =
  | { success: true }
  | { success: false; errors: Record<string, string[]>; message?: string };

const opcional = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

const clinicSchema = z.object({
  name: z.string().trim().min(2, 'Nome da clínica obrigatório').max(120),
  phone: opcional(20),
  email: z.string().trim().email('E-mail inválido').max(120).optional().or(z.literal('')),
  document: opcional(20),
  zipCode: opcional(9),
  street: opcional(120),
  addressNumber: opcional(12),
  complement: opcional(60),
  neighborhood: opcional(80),
  city: opcional(80),
  state: opcional(2),
});

// ─── Clinic data ─────────────────────────────────────────────────────────────

export async function getClinic() {
  const { tenantId } = await requireOwner();
  return prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      document: true,
      zipCode: true,
      street: true,
      addressNumber: true,
      complement: true,
      neighborhood: true,
      city: true,
      state: true,
      logoUrl: true,
    },
  });
}

export async function updateClinic(
  _prev: ClinicFormState | null,
  formData: FormData,
): Promise<ClinicFormState> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const parsed = clinicSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const d = parsed.data;

  // O documento sai impresso no contrato e no recibo que o paciente usa no
  // Imposto de Renda. Um CNPJ com dígito errado ali invalida o comprovante.
  if (d.document && onlyDigits(d.document)) {
    const problema = documentError(d.document);
    if (problema) return { success: false, errors: { document: [problema] } };
  }

  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      name: d.name,
      phone: d.phone || null,
      email: d.email || null,
      document: d.document && onlyDigits(d.document) ? formatDocument(d.document) : null,
      zipCode: d.zipCode || null,
      street: d.street || null,
      addressNumber: d.addressNumber || null,
      complement: d.complement || null,
      neighborhood: d.neighborhood || null,
      city: d.city || null,
      state: d.state ? d.state.toUpperCase() : null,
      address: composeAddress({ ...d, state: d.state ? d.state.toUpperCase() : null }),
    },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE', entity: 'Tenant', entityId: tenantId },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/', 'layout');
  return { success: true };
}

// ─── Tipo de clínica ─────────────────────────────────────────────────────────

/**
 * Troca entre Odontologia e Estética. Só o dono, porque muda a tela de todo
 * mundo. Não apaga nada: o que é do outro tipo some e volta se trocar de novo.
 */
export async function changeClinicType(next: Segment): Promise<{ ok: true } | { ok: false; message: string }> {
  const { tenantId, userId, role } = await requireOwner();
  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };
  if (role !== 'OWNER') return { ok: false, message: 'Só o dono da clínica troca o tipo.' };
  if (!(await clinicTypeEnabled(tenantId))) return { ok: false, message: 'Essa troca ainda não está disponível.' };
  const segment = parseSegment(next);
  if (!segment) return { ok: false, message: 'Escolha o tipo da clínica.' };

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.tenant.updateMany({ where: { id: tenantId, segment: { not: segment } }, data: { segment } });
    // Já era desse tipo (dois cliques): nada mudou, nada a registrar.
    if (count === 0) return;
    await tx.auditLog.create({
      data: {
        tenantId,
        userId,
        action: 'CLINIC_TYPE_CHANGED',
        entity: 'Tenant',
        entityId: tenantId,
        metadata: { from: SEGMENTS.find((s) => s !== segment), to: segment },
      },
    });
  });
  revalidatePath('/', 'layout');
  return { ok: true };
}

// ─── Business hours ────────────────────────────────────────────────────────────

export interface DayHours {
  open: boolean;
  start: string;
  end: string;
}

/** Index 0..6 = Sunday..Saturday (matches Date.getDay()). */
const DEFAULT_HOURS: DayHours[] = [
  { open: false, start: '08:00', end: '12:00' }, // Dom
  { open: true, start: '08:00', end: '18:00' }, // Seg
  { open: true, start: '08:00', end: '18:00' }, // Ter
  { open: true, start: '08:00', end: '18:00' }, // Qua
  { open: true, start: '08:00', end: '18:00' }, // Qui
  { open: true, start: '08:00', end: '18:00' }, // Sex
  { open: true, start: '08:00', end: '12:00' }, // Sáb
];

function isDayHours(v: unknown): v is DayHours {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as DayHours).open === 'boolean' &&
    typeof (v as DayHours).start === 'string' &&
    typeof (v as DayHours).end === 'string'
  );
}

export async function getBusinessHours(): Promise<DayHours[]> {
  const { tenantId } = await requireOwner();
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const settings = (tenant?.settings ?? {}) as Record<string, unknown>;
  const hours = settings.businessHours;
  if (Array.isArray(hours) && hours.length === 7 && hours.every(isDayHours)) {
    return hours as DayHours[];
  }
  return DEFAULT_HOURS;
}

export async function updateBusinessHours(hours: DayHours[]): Promise<{ ok: boolean }> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { ok: false };
  if (!Array.isArray(hours) || hours.length !== 7 || !hours.every(isDayHours)) {
    return { ok: false };
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const settings = (tenant?.settings ?? {}) as Record<string, unknown>;
  // Serialize to plain JSON so it satisfies Prisma's InputJsonValue type.
  const merged = JSON.parse(JSON.stringify({ ...settings, businessHours: hours }));
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: merged },
  });
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE_HOURS', entity: 'Tenant', entityId: tenantId },
  });
  revalidatePath('/configuracoes');
  return { ok: true };
}

// ─── Agendamento online ──────────────────────────────────────────────────────

/** As regras do agendamento online, o endereço público e o que dá para liberar. */
export async function getOnlineBookingSettings() {
  const { tenantId } = await requireOwner();
  const db = getTenantClient(tenantId);
  const [tenant, professionals, procedures] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, settings: true } }),
    db.professional.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.procedure.findMany({ where: { active: true, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, durationMinutes: true } }),
  ]);
  return {
    slug: tenant?.slug ?? '',
    settings: readOnlineBooking(tenant?.settings),
    professionals,
    procedures,
  };
}

export async function saveOnlineBookingSettings(input: OnlineBookingSettings): Promise<{ ok: true } | { ok: false; message: string }> {
  const { tenantId, userId } = await requireOwner();
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'configuracoes'));
  if (bloqueio) return { ok: false, message: bloqueio };

  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const settings = (tenant?.settings ?? {}) as Record<string, unknown>;
  // Passa pela mesma leitura da página pública: o que não fizer sentido volta ao padrão.
  const limpo = readOnlineBooking({ onlineBooking: input });
  // Só ids desta clínica.
  const db = getTenantClient(tenantId);
  const [profs, procs] = await Promise.all([
    db.professional.findMany({ where: { id: { in: limpo.professionalIds } }, select: { id: true } }),
    db.procedure.findMany({ where: { id: { in: limpo.procedureIds } }, select: { id: true } }),
  ]);
  limpo.professionalIds = profs.map((p) => p.id);
  limpo.procedureIds = procs.map((p) => p.id);

  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: JSON.parse(JSON.stringify({ ...settings, onlineBooking: limpo })) },
  });
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE_ONLINE_BOOKING', entity: 'Tenant', entityId: tenantId, metadata: { enabled: limpo.enabled } },
  });
  revalidatePath('/configuracoes');
  return { ok: true };
}
