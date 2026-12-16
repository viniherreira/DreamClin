'use server';

import { auth } from '@clerk/nextjs/server';
import { prisma, getTenantClient, type Prisma } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from '@/lib/zod';
import { initialCatalog } from '@/lib/segment';
import { tenantSegment } from '@/lib/segment-server';
import { refOutsideTenant, refErrorMessage } from '@/lib/owns';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { hasAestheticTools } from '@/lib/aesthetic-server';
import { aestheticToolsEnabled } from '@/lib/feature-flags';
import { MAX_PACKAGE_SESSIONS, readPackageTerms } from '@/lib/packages';
import { MAX_REPEAT_DAYS, MAX_REVIEW_DAYS, readRepeat, readReviewDays } from '@/lib/procedure-returns';

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function requireTenant() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const tenant = await prisma.tenant.findFirst({
    where: { users: { some: { clerkUserId: userId, active: true } } },
    select: { id: true },
  });
  if (!tenant) redirect('/onboarding');

  const user = await prisma.user.findFirst({
    where: { clerkUserId: userId, tenantId: tenant.id, active: true },
    select: { id: true },
  });

  if (!user) redirect('/sign-in');


  return { tenantId: tenant.id, userId: user.id };
}

/** Parses a BRL-masked string ("1.234,56" or "123456") into a Number. The mask
 *  is cents-based, so all digits are taken and the last two are the cents. */
function parseBRL(value: string): number {
  const digits = (value ?? '').replace(/\D/g, '');
  if (!digits) return 0;
  return Number(digits) / 100;
}

/** Seeds the default categories the first time a tenant has none. Safe to call
 *  on every list — only writes when the tenant has zero categories. */
async function ensureDefaultCategories(tenantId: string) {
  const count = await prisma.procedureCategory.count({ where: { tenantId } });
  if (count > 0) return;
  await prisma.procedureCategory.createMany({
    data: initialCatalog(await tenantSegment(tenantId)).map((c) => ({ name: c.name, color: c.color, tenantId, isDefault: true })),
    skipDuplicates: true,
  });
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type ProcedureFormState =
  | { success: true; procedureId: string }
  | { success: false; errors: Record<string, string[]>; message?: string };

export type CategoryFormState =
  | { success: true; categoryId: string }
  | { success: false; errors: Record<string, string[]> };

// ─── Schemas ─────────────────────────────────────────────────────────────────

const procedureSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter ao menos 2 caracteres').max(120),
  categoryId: z.string().optional().or(z.literal('')),
  description: z.string().max(1000).optional().or(z.literal('')),
  basePrice: z
    .string()
    .transform(parseBRL)
    .refine((v) => v > 0, { message: 'Valor deve ser maior que zero' }),
  durationMinutes: z.coerce.number().int().min(1, 'Duração obrigatória').max(1440),
  prepTimeMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  color: z.string().max(9).optional().or(z.literal('')),
  internalCode: z.string().max(40).optional().or(z.literal('')),
  materials: z.string().max(1000).optional().or(z.literal('')),
  allowsDiscount: z.coerce.boolean().optional(),
  maxDiscountPercent: z.coerce.number().min(0).max(100).optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter ao menos 2 caracteres').max(60),
  color: z.string().max(9).optional().or(z.literal('')),
});

// ─── List ────────────────────────────────────────────────────────────────────

export type ProcedureSort = 'name' | 'basePrice' | 'durationMinutes';

export async function listProcedures({
  search = '',
  categoryId,
  active,
  sort = 'name',
  dir = 'asc',
  page = 1,
}: {
  search?: string;
  categoryId?: string;
  active?: boolean;
  sort?: ProcedureSort;
  dir?: 'asc' | 'desc';
  page?: number;
}) {
  const { tenantId } = await requireTenant();
  await ensureDefaultCategories(tenantId);

  const db = getTenantClient(tenantId);
  const PAGE_SIZE = 20;

  const where = {
    deletedAt: null,
    ...(active !== undefined ? { active } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
  };

  const [procedures, total, categories] = await Promise.all([
    db.procedure.findMany({
      where,
      orderBy: { [sort]: dir },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        color: true,
        basePrice: true,
        durationMinutes: true,
        active: true,
        category: { select: { id: true, name: true, color: true } },
      },
    }),
    db.procedure.count({ where }),
    db.procedureCategory.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        color: true,
        isDefault: true,
        _count: { select: { procedures: true } },
      },
    }),
  ]);

  return {
    procedures: procedures.map((p) => ({ ...p, basePrice: Number(p.basePrice) })),
    total,
    pages: Math.ceil(total / PAGE_SIZE),
    categories,
    /** O que o cadastro mostra a mais: retornos (as duas áreas) e pacote (estética). */
    extras: { returns: await aestheticToolsEnabled(tenantId), packages: await hasAestheticTools(tenantId) },
  };
}

// ─── Get single ──────────────────────────────────────────────────────────────

export async function getProcedure(id: string) {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);

  const procedure = await db.procedure.findUnique({
    where: { id },
    include: {
      professionals: { select: { id: true } },
      _count: { select: { appointments: true, quoteItems: true } },
    },
  });

  if (!procedure || procedure.deletedAt) return null;

  return {
    ...procedure,
    basePrice: Number(procedure.basePrice),
    packagePrice: procedure.packagePrice != null ? Number(procedure.packagePrice) : null,
    maxDiscountPercent:
      procedure.maxDiscountPercent != null ? Number(procedure.maxDiscountPercent) : null,
    professionalIds: procedure.professionals.map((p) => p.id),
  };
}

// ─── Form data parsing ─────────────────────────────────────────────────────────

function parseProcedureForm(formData: FormData) {
  const raw = Object.fromEntries(formData.entries());
  const professionalIds = formData
    .getAll('professionalIds')
    .map((v) => String(v))
    .filter(Boolean);
  return { parsed: procedureSchema.safeParse(raw), professionalIds };
}

/**
 * Retornos (revisão e repetição) e o pacote que o orçamento sugere. Só mexe no
 * que a tela mandou: com a novidade desligada o formulário não tem estes campos
 * e o que estiver gravado fica como está. Pacote é só da clínica de estética.
 */
async function parseReturns(tenantId: string, formData: FormData): Promise<{ data: Prisma.ProcedureUncheckedUpdateInput; errors: Record<string, string[]> }> {
  const data: Record<string, unknown> = {};
  const errors: Record<string, string[]> = {};
  if (formData.has('reviewAfterDays') && (await aestheticToolsEnabled(tenantId))) {
    const revisao = readReviewDays(formData.get('reviewAfterDays'));
    const repetir = readRepeat(formData.get('repeatValue'), formData.get('repeatUnit'));
    if (revisao === undefined) errors.reviewAfterDays = [`A revisão vai de 1 a ${MAX_REVIEW_DAYS} dias.`];
    if (repetir === undefined) errors.repeatValue = [`Use de 1 dia a ${MAX_REPEAT_DAYS / 365} anos.`];
    data.reviewAfterDays = revisao ?? null;
    data.recurrenceIntervalDays = repetir ?? null;
  }
  if (formData.has('packageSessions') && (await hasAestheticTools(tenantId))) {
    const texto = String(formData.get('packageSessions') ?? '').trim();
    const p = readPackageTerms({ packageSessions: texto, packageValidityMonths: formData.get('packageValidityMonths'), packageIntervalDays: formData.get('packageIntervalDays') });
    if (texto && !p) errors.packageSessions = [`O pacote tem de 2 a ${MAX_PACKAGE_SESSIONS} sessões.`];
    const preco = parseBRL(String(formData.get('packagePrice') ?? ''));
    Object.assign(data, { packageSessions: p?.sessions ?? null, packageValidityMonths: p?.months ?? null, packageIntervalDays: p?.intervalDays ?? null, packagePrice: p && preco > 0 ? preco : null });
  }
  return { data: data as Prisma.ProcedureUncheckedUpdateInput, errors };
}

// ─── Create ──────────────────────────────────────────────────────────────────

export async function createProcedure(
  _prev: ProcedureFormState | null,
  formData: FormData,
): Promise<ProcedureFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const { parsed, professionalIds } = parseProcedureForm(formData);

  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const data = parsed.data;
  const retornos = await parseReturns(tenantId, formData);
  if (Object.keys(retornos.errors).length) return { success: false, errors: retornos.errors };

  const duplicate = await prisma.procedure.findFirst({
    where: { tenantId, name: data.name, deletedAt: null },
    select: { id: true },
  });
  if (duplicate) {
    return { success: false, errors: { name: ['Já existe um procedimento com este nome'] } };
  }

  const foreign = await refOutsideTenant(tenantId, { professionalIds, categoryId: data.categoryId });
  if (foreign) return { success: false, errors: {}, message: refErrorMessage(foreign) };

  const procedure = await prisma.procedure.create({
    data: {
      tenantId,
      name: data.name,
      categoryId: data.categoryId || null,
      description: data.description || null,
      basePrice: data.basePrice,
      durationMinutes: data.durationMinutes,
      prepTimeMinutes: data.prepTimeMinutes ?? null,
      color: data.color || null,
      internalCode: data.internalCode || null,
      materials: data.materials || null,
      allowsDiscount: data.allowsDiscount ?? false,
      maxDiscountPercent: data.allowsDiscount ? (data.maxDiscountPercent ?? null) : null,
      ...(retornos.data as Pick<Prisma.ProcedureUncheckedCreateInput, 'reviewAfterDays' | 'recurrenceIntervalDays' | 'packageSessions' | 'packagePrice' | 'packageValidityMonths' | 'packageIntervalDays'>),
      createdById: userId,
      updatedById: userId,
      professionals: professionalIds.length
        ? { connect: professionalIds.map((id) => ({ id })) }
        : undefined,
    },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'CREATE', entity: 'Procedure', entityId: procedure.id },
  });

  revalidatePath('/procedimentos');
  return { success: true, procedureId: procedure.id };
}

// ─── Update ──────────────────────────────────────────────────────────────────

export async function updateProcedure(
  id: string,
  _prev: ProcedureFormState | null,
  formData: FormData,
): Promise<ProcedureFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const { parsed, professionalIds } = parseProcedureForm(formData);

  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const data = parsed.data;
  const retornos = await parseReturns(tenantId, formData);
  if (Object.keys(retornos.errors).length) return { success: false, errors: retornos.errors };

  const duplicate = await prisma.procedure.findFirst({
    where: { tenantId, name: data.name, deletedAt: null, NOT: { id } },
    select: { id: true },
  });
  if (duplicate) {
    return { success: false, errors: { name: ['Já existe um procedimento com este nome'] } };
  }

  const foreign = await refOutsideTenant(tenantId, { professionalIds, categoryId: data.categoryId });
  if (foreign) return { success: false, errors: {}, message: refErrorMessage(foreign) };

  await prisma.procedure.update({
    where: { id, tenantId },
    data: {
      name: data.name,
      categoryId: data.categoryId || null,
      description: data.description || null,
      basePrice: data.basePrice,
      durationMinutes: data.durationMinutes,
      prepTimeMinutes: data.prepTimeMinutes ?? null,
      color: data.color || null,
      internalCode: data.internalCode || null,
      materials: data.materials || null,
      allowsDiscount: data.allowsDiscount ?? false,
      maxDiscountPercent: data.allowsDiscount ? (data.maxDiscountPercent ?? null) : null,
      ...retornos.data,
      updatedById: userId,
      professionals: { set: professionalIds.map((pid) => ({ id: pid })) },
    },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE', entity: 'Procedure', entityId: id },
  });

  revalidatePath('/procedimentos');
  return { success: true, procedureId: id };
}

// ─── Toggle active ─────────────────────────────────────────────────────────────

export async function toggleProcedureActive(id: string) {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return;

  const procedure = await prisma.procedure.findFirst({ where: { id, tenantId } });
  if (!procedure) return;

  await prisma.procedure.update({
    where: { id, tenantId },
    data: { active: !procedure.active, updatedById: userId },
  });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: procedure.active ? 'DEACTIVATE' : 'ACTIVATE',
      entity: 'Procedure',
      entityId: id,
    },
  });

  revalidatePath('/procedimentos');
}

// ─── Soft delete ────────────────────────────────────────────────────────────────

export async function deleteProcedure(id: string) {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return;

  await prisma.procedure.update({
    where: { id, tenantId },
    data: { deletedAt: new Date(), active: false, updatedById: userId },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'DELETE', entity: 'Procedure', entityId: id },
  });

  revalidatePath('/procedimentos');
}

// ─── Duplicate ──────────────────────────────────────────────────────────────────

export async function duplicateProcedure(id: string): Promise<ProcedureFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const db = getTenantClient(tenantId);

  const source = await db.procedure.findUnique({
    where: { id },
    include: { professionals: { select: { id: true } } },
  });
  if (!source || source.deletedAt) {
    return { success: false, errors: { name: ['Procedimento não encontrado'] } };
  }

  // Find an available "(cópia)" name.
  let name = `${source.name} (cópia)`;
  let n = 2;
  while (await prisma.procedure.findFirst({ where: { tenantId, name, deletedAt: null }, select: { id: true } })) {
    name = `${source.name} (cópia ${n++})`;
  }

  const copy = await prisma.procedure.create({
    data: {
      tenantId,
      name,
      categoryId: source.categoryId,
      description: source.description,
      basePrice: source.basePrice,
      durationMinutes: source.durationMinutes,
      prepTimeMinutes: source.prepTimeMinutes,
      color: source.color,
      internalCode: source.internalCode,
      materials: source.materials,
      allowsDiscount: source.allowsDiscount,
      maxDiscountPercent: source.maxDiscountPercent,
      createdById: userId,
      updatedById: userId,
      professionals: { connect: source.professionals.map((p) => ({ id: p.id })) },
    },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'DUPLICATE', entity: 'Procedure', entityId: copy.id },
  });

  revalidatePath('/procedimentos');
  return { success: true, procedureId: copy.id };
}

// ─── Professionals (for multi-select) ────────────────────────────────────────────

export async function listProfessionals() {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);
  return db.professional.findMany({
    where: { active: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, specialty: true },
  });
}

// ─── Categories ──────────────────────────────────────────────────────────────────

export async function listCategories() {
  const { tenantId } = await requireTenant();
  await ensureDefaultCategories(tenantId);
  const db = getTenantClient(tenantId);
  return db.procedureCategory.findMany({
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      color: true,
      isDefault: true,
      _count: { select: { procedures: true } },
    },
  });
}

export async function createCategory(
  _prev: CategoryFormState | null,
  formData: FormData,
): Promise<CategoryFormState> {
  const { tenantId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: { name: [bloqueio] } };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { success: false, errors: { name: [semAcesso] } };
  const parsed = categorySchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }

  const existing = await prisma.procedureCategory.findFirst({
    where: { tenantId, name: parsed.data.name },
    select: { id: true },
  });
  if (existing) {
    return { success: false, errors: { name: ['Já existe uma categoria com este nome'] } };
  }

  const category = await prisma.procedureCategory.create({
    data: { tenantId, name: parsed.data.name, color: parsed.data.color || null },
  });

  revalidatePath('/procedimentos');
  return { success: true, categoryId: category.id };
}

export async function updateCategory(id: string, name: string, color?: string) {
  const { tenantId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return;
  const trimmed = name.trim();
  if (trimmed.length < 2) return;

  const clash = await prisma.procedureCategory.findFirst({
    where: { tenantId, name: trimmed, NOT: { id } },
    select: { id: true },
  });
  if (clash) return;

  await prisma.procedureCategory.update({
    where: { id, tenantId },
    data: { name: trimmed, color: color || null },
  });
  revalidatePath('/procedimentos');
}

export async function deleteCategory(id: string) {
  const { tenantId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return;

  // Detach procedures from the category before removing it (categoryId is optional).
  await prisma.procedure.updateMany({
    where: { tenantId, categoryId: id },
    data: { categoryId: null },
  });
  await prisma.procedureCategory.delete({ where: { id, tenantId } });
  revalidatePath('/procedimentos');
}
