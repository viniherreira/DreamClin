'use server';

import { auth } from '@clerk/nextjs/server';
import { segmentBlocked, tenantSegment } from '@/lib/segment-server';
import { decrypt, prisma, getTenantClient, Prisma } from '@clinicaiq/db';
import type { ContractDocumentProps, QuoteDocumentProps } from '@clinicaiq/pdf';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { timelineQuote } from '@/lib/timeline-hooks';
import { clinicTemplatesEnabled, quoteLinkEnabled } from '@/lib/feature-flags';
import { approvedClinicTemplate } from '@/lib/clinic-templates-sync';
import { activeCloudAccount } from '@/lib/cloud-account';
import { quoteStillValid } from '@/lib/quote-validity';
import { siteUrl } from '@/lib/company';
import { nationalPhone } from '@/lib/phone';
import { z } from '@/lib/zod';
import { addDays } from 'date-fns';
import { capabilityToken } from '@/lib/tokens';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { requireCapability } from '@/lib/guard';
import { refOutsideTenant, refErrorMessage } from '@/lib/owns';
import { notifyCrm } from '@/crm/notify';
import { bridge, bridgeDeletePayment, bridgePayment, bridgeQuoteAccepted, bridgeQuoteDeleting, bridgeQuoteReopened } from '@/fin/bridge';
import { checkQuoteOpenTx } from '@/fin/quotes';
import { describePayment, isPaymentMethod, MAX_INSTALLMENTS } from '@/lib/payment-terms';
import { loadClinicInfo, loadPatientDocData } from '@/lib/documents';
import {
  contractGaps,
  contractTitle,
  DEFAULT_QUOTE_TERMS,
  isMinor,
  maritalStatusText,
  type DocumentGap,
} from '@/lib/document-content';
import { valorPorExtenso } from '@/lib/extenso';
import { clinicToday, instantDateBR, instantDateLongBR, instantDateTimeBR, wallDateBR } from '@/lib/tz';
import { facesText, isKind, KINDS } from '@/lib/odontogram';
import { computeQuoteTotals, quoteDiscountError, readDiscountValue } from '@/lib/quote-totals';
import { hasAestheticTools } from '@/lib/aesthetic-server';
import { itemPackageText, MAX_PACKAGE_INTERVAL, MAX_PACKAGE_MONTHS, MAX_PACKAGE_SESSIONS, readPackageTerms } from '@/lib/packages';
import { cancelPackagesTx, createPackagesTx, packageBlocksQuoteChange } from '@/lib/packages-server';

// ─── Auth ──────────────────────────────────────────────────────────────────────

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

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** BRL-masked string → number (cents-based). */
function parseBRL(value: string | number): number {
  if (typeof value === 'number') return value;
  const digits = (value ?? '').replace(/\D/g, '');
  if (!digits) return 0;
  return Number(digits) / 100;
}

async function nextQuoteNumber(tenantId: string): Promise<number> {
  const last = await prisma.quote.findFirst({
    where: { tenantId },
    orderBy: { number: 'desc' },
    select: { number: true },
  });
  return (last?.number ?? 0) + 1;
}

/** Totais em centavos inteiros (mesma conta da tela). */
const computeTotals = computeQuoteTotals;

// ─── List ──────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 20;

export async function listQuotes({
  search = '',
  status,
  page = 1,
}: {
  search?: string;
  status?: string;
  page?: number;
}) {
  // Server Action é endereço público: o perfil é conferido aqui, não só na página.
  await requireCapability('financeiro');
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);

  const where = {
    ...(status ? { status: status as never } : {}),
    ...(search ? { patient: { name: { contains: search, mode: 'insensitive' as const } } } : {}),
  };

  const [quotes, total, valueAgg, paidAgg, acceptedCount] = await Promise.all([
    db.quote.findMany({
      where,
      orderBy: { number: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        number: true,
        status: true,
        total: true,
        validUntil: true,
        createdAt: true,
        patient: { select: { id: true, name: true } },
        _count: { select: { items: true } },
        payments: { select: { amount: true } },
      },
    }),
    db.quote.count({ where }),
    // Totals below cover the whole filtered set, not just the current page.
    db.quote.aggregate({ where, _sum: { total: true } }),
    // Só pagamento de orçamento: sem filtro, `quote: {}` não exclui o pagamento avulso
    // (quoteId nulo) e o "Recebido" passava do valor total dos orçamentos.
    db.payment.aggregate({ where: { quoteId: { not: null }, quote: where }, _sum: { amount: true } }),
    db.quote.count({ where: { ...where, status: 'ACCEPTED' } }),
  ]);

  const totalValue = Number(valueAgg._sum.total ?? 0);
  const totalPaid = Number(paidAgg._sum.amount ?? 0);

  return {
    quotes: quotes.map((q) => ({
      ...q,
      total: Number(q.total),
      paid: q.payments.reduce((s, p) => s + Number(p.amount), 0),
      payments: undefined,
    })),
    total,
    pages: Math.ceil(total / PAGE_SIZE),
    totals: {
      value: totalValue,
      paid: totalPaid,
      pending: Math.max(0, totalValue - totalPaid),
      accepted: acceptedCount,
    },
  };
}

// ─── Read single (internal) ──────────────────────────────────────────────────

export async function getQuote(id: string) {
  await requireCapability('financeiro');
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);
  const quote = await db.quote.findUnique({
    where: { id },
    include: {
      patient: { select: { id: true, name: true, controlNumber: true } },
      professional: { select: { id: true, name: true, registration: true } },
      items: { orderBy: { id: 'asc' } },
      payments: { orderBy: { paidAt: 'desc' } },
    },
  });
  if (!quote) return null;
  return {
    ...quote,
    discountValue: Number(quote.discountValue),
    subtotal: Number(quote.subtotal),
    total: Number(quote.total),
    downPayment: Number(quote.downPayment),
    items: quote.items.map((it) => ({
      ...it,
      unitPrice: Number(it.unitPrice),
      discountPercent: Number(it.discountPercent ?? 0),
      total: Number(it.total),
    })),
    payments: quote.payments.map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      method: p.method,
      notes: p.notes,
      paidAt: p.paidAt,
    })),
  };
}

// ─── Patient / procedure pickers ───────────────────────────────────────────────

export async function searchQuotePatients(query: string) {
  const { tenantId } = await requireTenant();
  // Tokenized match — same behavior as the agenda search (full names work).
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length === 0) return [];
  const db = getTenantClient(tenantId);
  const patients = await db.patient.findMany({
    where: {
      deletedAt: null,
      active: true,
      AND: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })),
    },
    select: { id: true, name: true, controlNumber: true },
    take: 10,
    orderBy: { name: 'asc' },
  });
  return patients;
}

export async function listQuoteProcedures() {
  const { tenantId } = await requireTenant();
  const db = getTenantClient(tenantId);
  const procedures = await db.procedure.findMany({
    where: { active: true, deletedAt: null },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      basePrice: true,
      allowsDiscount: true,
      maxDiscountPercent: true,
      durationMinutes: true,
      internalCode: true,
      packageSessions: true,
      packagePrice: true,
      packageValidityMonths: true,
      packageIntervalDays: true,
      category: { select: { name: true } },
    },
  });
  const vendePacote = await hasAestheticTools(tenantId);
  return procedures.map(({ category, packageSessions, packagePrice, packageValidityMonths, packageIntervalDays, ...p }) => ({
    ...p,
    package: vendePacote && packageSessions ? { sessions: packageSessions, price: packagePrice != null ? Number(packagePrice) : null, months: packageValidityMonths, intervalDays: packageIntervalDays } : null,
    category: category?.name ?? null,
    basePrice: Number(p.basePrice),
    maxDiscountPercent: p.maxDiscountPercent != null ? Number(p.maxDiscountPercent) : null,
  }));
}

/** Quem pode ser o responsável pelo tratamento: profissionais ativos. */
export async function listQuoteProfessionals() {
  const { tenantId } = await requireTenant();
  return prisma.professional.findMany({
    where: { tenantId, active: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, registration: true },
  });
}

/** Pre-selects a patient when the quote is started from the agenda or a record. */
/**
 * Os itens a fazer do odontograma, prontos para o orçamento: um por dente,
 * com o procedimento da tabela (e o preço dele) quando estiver ligado.
 */
export async function planQuoteItems(patientId: string) {
  const { tenantId } = await requireTenant();
  if (await segmentBlocked(tenantId, 'odontograma')) return [];
  const plano = await getTenantClient(tenantId).toothFinding.findMany({
    where: { patientId, status: 'PLANNED' },
    orderBy: [{ toothNumber: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      toothNumber: true,
      kind: true,
      surfaces: true,
      note: true,
      procedure: { select: { id: true, name: true, basePrice: true, allowsDiscount: true, maxDiscountPercent: true } },
    },
  });
  return plano.map((f) => {
    const faces = facesText(f.surfaces, f.toothNumber);
    const tipo = isKind(f.kind) ? KINDS[f.kind].label : f.kind;
    const p = f.procedure;
    return {
      key: `plano-${f.id}`,
      procedureId: p?.id ?? null,
      name: p?.name ?? tipo,
      description: `Dente ${f.toothNumber}${faces ? ` (${faces})` : ''}${p && p.name !== tipo ? ` · ${tipo}` : ''}`.slice(0, 160),
      unitPrice: p ? Number(p.basePrice) : 0,
      quantity: 1,
      discountPercent: 0,
      maxDiscount: p ? (p.allowsDiscount ? (p.maxDiscountPercent != null ? Number(p.maxDiscountPercent) : 100) : 0) : 100,
    };
  });
}

/** Os itens que faltam de um plano de tratamento (o caminho das clínicas sem odontograma). */
export async function treatmentPlanQuoteItems(patientId: string, planId: string) {
  const { tenantId } = await requireTenant();
  if (await capabilityBlocked(tenantId, 'prontuario')) return [];
  const db = getTenantClient(tenantId);
  const itens = await db.treatmentPlanItem.findMany({
    where: { planId, plan: { patientId }, doneAt: null },
    orderBy: { order: 'asc' },
    select: { id: true, procedureId: true, description: true, region: true, quantity: true, priceCents: true },
  });
  const procs = await db.procedure.findMany({
    where: { id: { in: itens.map((i) => i.procedureId).filter((x): x is string => Boolean(x)) } },
    select: { id: true, name: true, allowsDiscount: true, maxDiscountPercent: true },
  });
  const porId = new Map(procs.map((p) => [p.id, p]));
  return itens.map((i) => {
    const p = i.procedureId ? porId.get(i.procedureId) : undefined;
    return {
      key: `plano-${i.id}`,
      procedureId: p?.id ?? null,
      name: (p?.name ?? i.description).slice(0, 160),
      description: (i.region || (p && i.description !== p.name ? i.description : '')).slice(0, 160),
      unitPrice: i.priceCents / 100,
      quantity: i.quantity,
      discountPercent: 0,
      maxDiscount: p ? (p.allowsDiscount ? (p.maxDiscountPercent != null ? Number(p.maxDiscountPercent) : 100) : 0) : 100,
    };
  });
}

export async function getQuotePatient(patientId: string) {
  const { tenantId } = await requireTenant();
  const patient = await prisma.patient.findFirst({
    where: { id: patientId, tenantId },
    select: { id: true, name: true, controlNumber: true },
  });
  return patient;
}

// ─── Create / update ──────────────────────────────────────────────────────────

const itemSchema = z.object({
  procedureId: z.string().nullable().optional(),
  name: z.string().trim().min(1, 'Dê um nome a cada item').max(160),
  /** Dente, região ou detalhe do item. */
  description: z.string().trim().max(160).optional().or(z.literal('')),
  unitPrice: z.coerce.number().min(0),
  quantity: z.coerce.number().int().min(1).max(999),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
  /** Item vendido como pacote de sessões. */
  packageSessions: z.coerce.number().int().min(2, 'O pacote tem pelo menos 2 sessões').max(MAX_PACKAGE_SESSIONS).nullable().optional(),
  packageValidityMonths: z.coerce.number().int().min(1).max(MAX_PACKAGE_MONTHS).nullable().optional(),
  packageIntervalDays: z.coerce.number().int().min(1).max(MAX_PACKAGE_INTERVAL).nullable().optional(),
});

const quoteSchema = z.object({
  patientId: z.string().min(1, 'Selecione um paciente'),
  professionalId: z.string().max(60).optional().or(z.literal('')),
  discountType: z.enum(['PERCENT', 'FIXED']).default('PERCENT'),
  discountValue: z.coerce.number({ error: 'Confira o valor do desconto.' }).finite('Confira o valor do desconto.').min(0, 'O desconto não pode ser negativo.').default(0),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de validade inválida'),
  paymentMethod: z
    .string()
    .optional()
    .or(z.literal(''))
    .refine((v) => !v || isPaymentMethod(v), 'Forma de pagamento inválida'),
  downPayment: z.coerce.number().min(0).default(0),
  installments: z.coerce.number().int().min(1).max(MAX_INSTALLMENTS).default(1),
  notes: z.string().max(2000).optional().or(z.literal('')),
  internalNotes: z.string().max(2000).optional().or(z.literal('')),
  items: z.array(itemSchema).min(1, 'Adicione ao menos um item'),
});

export type QuoteFormState =
  | { success: true; quoteId: string }
  | { success: false; errors: Record<string, string[]>; message?: string };

function parseQuoteForm(formData: FormData) {
  let items: unknown = [];
  try {
    items = JSON.parse(String(formData.get('items') ?? '[]'));
  } catch {
    items = [];
  }
  return quoteSchema.safeParse({
    patientId: formData.get('patientId'),
    professionalId: formData.get('professionalId') || '',
    discountType: formData.get('discountType') || 'PERCENT',
    // Número simples, como a entrada: "10" é 10% e "150.5" é R$ 150,50 (não passa pelo parseBRL).
    discountValue: readDiscountValue(formData.get('discountValue')) ?? Number.NaN,
    validUntil: formData.get('validUntil'),
    paymentMethod: formData.get('paymentMethod') || '',
    downPayment: Number(formData.get('downPayment') ?? 0) || 0,
    installments: formData.get('installments') || 1,
    notes: formData.get('notes') || '',
    internalNotes: formData.get('internalNotes') || '',
    items,
  });
}

/**
 * Entrada maior que o total não é erro de digitação inofensivo: o contrato
 * sairia dizendo que o paciente paga de entrada mais do que deve. Melhor
 * recusar com a frase certa do que imprimir isso.
 */
function paymentError(downPayment: number, total: number): string | null {
  if (downPayment > total + 0.004) return 'A entrada não pode ser maior que o total do orçamento.';
  return null;
}

/** Campos de pagamento e responsável, iguais na criação e na edição. */
function termsData(data: z.infer<typeof quoteSchema>) {
  return {
    professionalId: data.professionalId || null,
    paymentMethod: data.paymentMethod || null,
    downPayment: Math.round(data.downPayment * 100) / 100,
    installments: data.installments,
  };
}

/**
 * Os campos de pacote de cada item. Pacote é da clínica de estética: nas outras,
 * o que vier da tela é ignorado e o item é um item comum.
 */
async function packageFields(tenantId: string) {
  const vende = await hasAestheticTools(tenantId);
  return (it: z.infer<typeof itemSchema>) => {
    const p = vende ? readPackageTerms(it) : null;
    return { packageSessions: p?.sessions ?? null, packageValidityMonths: p?.months ?? null, packageIntervalDays: p?.intervalDays ?? null };
  };
}

export async function createQuote(
  _prev: QuoteFormState | null,
  formData: FormData,
): Promise<QuoteFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const parsed = parseQuoteForm(formData);
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const data = parsed.data;
  const { subtotal, total, lines } = computeTotals(data.items, data.discountType, data.discountValue);
  const desconto = quoteDiscountError(data.discountType, data.discountValue, subtotal);
  if (desconto) return { success: false, errors: { discountValue: [desconto] }, message: desconto };

  const pagamento = paymentError(data.downPayment, total);
  if (pagamento) return { success: false, errors: { downPayment: [pagamento] }, message: pagamento };

  const foreign = await refOutsideTenant(tenantId, {
    patientId: data.patientId,
    professionalId: data.professionalId || null,
    procedureIds: data.items.map((it) => it.procedureId),
  });
  if (foreign) return { success: false, errors: {}, message: refErrorMessage(foreign) };

  const pacote = await packageFields(tenantId);
  const criar = (number: number) => prisma.quote.create({
    data: {
      tenantId,
      patientId: data.patientId,
      number,
      status: 'DRAFT',
      // O link do orçamento é a credencial: 256 bits do CSPRNG, não um cuid.
      publicToken: capabilityToken(),
      discountType: data.discountType,
      discountValue: data.discountValue,
      subtotal,
      total,
      validUntil: new Date(data.validUntil),
      ...termsData(data),
      notes: data.notes || null,
      internalNotes: data.internalNotes || null,
      createdById: userId,
      updatedById: userId,
      items: {
        create: data.items.map((it, i) => ({
          procedureId: it.procedureId || null,
          name: it.name,
          description: it.description || null,
          unitPrice: it.unitPrice,
          quantity: it.quantity,
          discountPercent: it.discountPercent,
          total: lines[i],
          ...pacote(it),
        })),
      },
    },
  });
  // Dois orçamentos criados juntos podem pegar o mesmo número: tenta o próximo.
  let quote: Awaited<ReturnType<typeof criar>> | null = null;
  for (let tentativa = 0; !quote; tentativa++) {
    try {
      quote = await criar(await nextQuoteNumber(tenantId));
    } catch (e) {
      const repetido = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('number');
      if (!repetido || tentativa >= 4) throw e;
    }
  }

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'CREATE', entity: 'Quote', entityId: quote.id },
  });
  after(() => notifyCrm(tenantId, { type: 'quote.created', patientId: data.patientId, quoteId: quote.id }));
  after(() => timelineQuote(tenantId, quote.id, 'quote.created', userId));

  revalidatePath('/orcamentos');
  return { success: true, quoteId: quote.id };
}

export async function updateQuote(
  id: string,
  _prev: QuoteFormState | null,
  formData: FormData,
): Promise<QuoteFormState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: {}, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { success: false, errors: {}, message: semAcesso };
  const existing = await prisma.quote.findFirst({ where: { id, tenantId }, select: { status: true } });
  if (!existing) return { success: false, errors: {}, message: 'Orçamento não encontrado' };
  if (existing.status !== 'DRAFT') {
    return { success: false, errors: {}, message: 'Só é possível editar orçamentos em rascunho' };
  }

  const parsed = parseQuoteForm(formData);
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }
  const data = parsed.data;
  const { subtotal, total, lines } = computeTotals(data.items, data.discountType, data.discountValue);
  const desconto = quoteDiscountError(data.discountType, data.discountValue, subtotal);
  if (desconto) return { success: false, errors: { discountValue: [desconto] }, message: desconto };

  const pagamento = paymentError(data.downPayment, total);
  if (pagamento) return { success: false, errors: { downPayment: [pagamento] }, message: pagamento };

  const foreign = await refOutsideTenant(tenantId, {
    patientId: data.patientId,
    professionalId: data.professionalId || null,
    procedureIds: data.items.map((it) => it.procedureId),
  });
  if (foreign) return { success: false, errors: {}, message: refErrorMessage(foreign) };

  const pacote = await packageFields(tenantId);
  await prisma.$transaction([
    prisma.quoteItem.deleteMany({ where: { quoteId: id } }),
    prisma.quote.update({
      where: { id, tenantId },
      data: {
        patientId: data.patientId,
        discountType: data.discountType,
        discountValue: data.discountValue,
        subtotal,
        total,
        validUntil: new Date(data.validUntil),
        ...termsData(data),
        notes: data.notes || null,
        internalNotes: data.internalNotes || null,
        updatedById: userId,
        items: {
          create: data.items.map((it, i) => ({
            procedureId: it.procedureId || null,
            name: it.name,
            description: it.description || null,
            unitPrice: it.unitPrice,
            quantity: it.quantity,
            discountPercent: it.discountPercent,
            total: lines[i],
            ...pacote(it),
          })),
        },
      },
    }),
  ]);

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE', entity: 'Quote', entityId: id },
  });

  revalidatePath('/orcamentos');
  revalidatePath(`/orcamentos/${id}`);
  return { success: true, quoteId: id };
}

// ─── Status actions ────────────────────────────────────────────────────────────

export async function sendQuote(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  const quote = await prisma.quote.findFirst({ where: { id, tenantId }, select: { status: true } });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado' };

  if (quote.status === 'ACCEPTED') return { ok: false, message: 'Este orçamento já está aprovado. Para mudar algo, reabra antes.' };
  if (quote.status === 'REJECTED') return { ok: false, message: 'Este orçamento foi recusado e não pode ser enviado de novo.' };

  // A condição vai na gravação: se o paciente aprovar no meio tempo, o envio não
  // desfaz a aprovação (que já virou parcela no financeiro).
  const mudou = await prisma.quote.updateMany({
    where: { id, tenantId, status: { in: ['DRAFT', 'SENT', 'VIEWED', 'EXPIRED'] } },
    data: { status: 'SENT', sentAt: new Date(), updatedById: userId },
  });
  if (mudou.count === 0) return { ok: false, message: 'Este orçamento acabou de mudar. Atualize a página.' };

  // Best-effort WhatsApp dispatch (mock in dev).
  try {
    const { dispatchQuoteMessage } = await import('@/lib/whatsapp');
    await dispatchQuoteMessage(id);
  } catch {}

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'SEND', entity: 'Quote', entityId: id },
  });

  revalidatePath('/orcamentos');
  revalidatePath(`/orcamentos/${id}`);
  return { ok: true };
}

/**
 * O orçamento vai para o paciente pelo link: o rascunho vira "Enviado" e a
 * página pública passa a aceitar resposta. Não manda mensagem: a clínica copia o
 * link ou abre o WhatsApp dela com o texto pronto.
 */
export async function markQuoteSent(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  if (!(await quoteLinkEnabled(tenantId))) return { ok: false, message: 'O envio por link ainda não está liberado para esta clínica.' };
  const quote = await prisma.quote.findFirst({ where: { id, tenantId }, select: { status: true, validUntil: true } });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado' };
  if (quote.status === 'ACCEPTED' || quote.status === 'REJECTED') return { ok: false, message: 'Este orçamento já foi respondido. Atualize a página.' };
  // Vencido, o paciente abriria o link e só leria que expirou.
  if (quote.status === 'EXPIRED' || !quoteStillValid(quote.validUntil, clinicToday())) {
    return { ok: false, message: 'A validade deste orçamento já passou. Edite a data antes de enviar.' };
  }
  if (quote.status !== 'DRAFT') return { ok: true };

  const mudou = await prisma.quote.updateMany({
    where: { id, tenantId, status: 'DRAFT' },
    data: { status: 'SENT', sentAt: new Date(), updatedById: userId },
  });
  if (mudou.count === 0) return { ok: false, message: 'Este orçamento acabou de mudar. Atualize a página.' };
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'MARK_SENT', entity: 'Quote', entityId: id },
  });
  after(() => timelineQuote(tenantId, id, 'quote.sent', userId));
  revalidatePath('/orcamentos');
  revalidatePath(`/orcamentos/${id}`);
  return { ok: true };
}

/** Manda o orçamento pelo WhatsApp oficial da clínica, com o texto aprovado pela Meta. */
export async function sendQuoteOnWhatsApp(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireTenant();
  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };
  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  const db = getTenantClient(tenantId);
  const quote = await db.quote.findFirst({ where: { id }, select: { status: true, validUntil: true } });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado' };
  if ((quote.status !== 'SENT' && quote.status !== 'VIEWED') || !quoteStillValid(quote.validUntil, clinicToday())) {
    return { ok: false, message: 'Este orçamento não pode ser enviado agora. Atualize a página.' };
  }
  // Dois cliques não mandam duas vezes.
  const agora = await db.whatsAppMessage.findFirst({
    where: { quoteId: id, status: { not: 'FAILED' }, createdAt: { gte: new Date(Date.now() - 2 * 60_000) } },
    select: { id: true },
  });
  if (agora) return { ok: false, message: 'Este orçamento acabou de ser enviado.' };
  const { dispatchQuoteMessage } = await import('@/lib/whatsapp');
  const r = await dispatchQuoteMessage(id);
  if (!r.success) return { ok: false, message: r.error ?? 'O envio falhou. Tente de novo.' };
  await prisma.auditLog.create({ data: { tenantId, userId, action: 'SEND_WHATSAPP', entity: 'Quote', entityId: id } });
  return { ok: true };
}

/** O link público e o telefone do paciente, para o bloco de enviar. Nulo com a bandeira desligada. */
export async function getQuoteShare(id: string): Promise<{ url: string; phone: string; text: string; official: boolean } | null> {
  await requireCapability('financeiro');
  const { tenantId } = await requireTenant();
  if (!(await quoteLinkEnabled(tenantId))) return null;
  const q = await prisma.quote.findFirst({
    where: { id, tenantId },
    select: { publicToken: true, patient: { select: { name: true, phoneEncrypted: true } }, tenant: { select: { name: true } } },
  });
  if (!q) return null;
  let phone = '';
  try {
    phone = nationalPhone(decrypt(q.patient.phoneEncrypted, process.env.ENCRYPTION_MASTER_KEY ?? '', tenantId));
  } catch {
    // Sem telefone legível, fica o link para copiar e o QR code.
  }
  const primeiroNome = q.patient.name.trim().split(/\s+/)[0] ?? '';
  return {
    url: `${siteUrl()}/orcamento/${q.publicToken}`,
    phone,
    // Com um texto aprovado pela Meta, sai direto pelo número da clínica.
    official: Boolean(phone) && (await clinicTemplatesEnabled(tenantId)) && Boolean(await approvedClinicTemplate(tenantId, 'QUOTE_SENT')) && Boolean(await activeCloudAccount(tenantId)),
    text: `Olá, ${primeiroNome}! Aqui é da ${q.tenant.name}. Segue o seu orçamento para você ver e responder:`,
  };
}

// ─── Pagamentos do orçamento ───────────────────────────────────────────────────

const quotePaymentSchema = z.object({
  amount: z.string().transform(parseBRL).refine((v) => v > 0, { message: 'Valor obrigatório' }),
  method: z.string().trim().max(40).optional().or(z.literal('')),
  notes: z.string().trim().max(300).optional().or(z.literal('')),
  /** Dia do pagamento na clínica (AAAA-MM-DD). Vazio = agora. */
  paidOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal('')),
  /** O que faltava receber, em centavos, quando a tela abriu (recusa o clique duplo). */
  expectedOpen: z
    .string()
    .regex(/^\d{1,12}$/)
    .optional()
    .or(z.literal('')),
});

export type QuotePaymentState =
  | { success: true; paymentId: string }
  | { success: false; errors: Record<string, string[]> };

/**
 * O instante gravado para um pagamento lançado com data: hoje é agora; outro
 * dia é meio-dia de Brasília (15h UTC), para cair no mesmo dia em qualquer
 * relatório por data.
 */
function paidAtFor(day: string | undefined, today: string): Date | 'futuro' {
  if (!day || day === today) return new Date();
  if (day > today) return 'futuro';
  return new Date(`${day}T15:00:00.000Z`);
}

export async function addQuotePayment(
  quoteId: string,
  _prev: QuotePaymentState | null,
  formData: FormData,
): Promise<QuotePaymentState> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { success: false, errors: { amount: [bloqueio] } };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { success: false, errors: { amount: [semAcesso] } };
  const parsed = quotePaymentSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }

  const quote = await prisma.quote.findFirst({
    where: { id: quoteId, tenantId },
    select: { id: true, patientId: true, total: true, payments: { select: { amount: true } } },
  });
  if (!quote) return { success: false, errors: { amount: ['Orçamento não encontrado'] } };

  // Não deixa receber mais do que o orçamento vale: quase sempre é dígito a mais.
  const pago = quote.payments.reduce((t, p) => t + Number(p.amount), 0);
  const falta = Math.round((Number(quote.total) - pago) * 100) / 100;
  if (parsed.data.amount > falta + 0.004) {
    return {
      success: false,
      errors: { amount: [falta > 0 ? `Passa do que falta receber (${formatBRLText(falta)}).` : 'Este orçamento já está todo pago.'] },
    };
  }
  const paidAt = paidAtFor(parsed.data.paidOn || undefined, clinicToday());
  if (paidAt === 'futuro') return { success: false, errors: { paidOn: ['A data do pagamento não pode ser no futuro.'] } };
  const expectedOpenCents = parsed.data.expectedOpen ? Number(parsed.data.expectedOpen) : undefined;

  // Financeiro completo ligado: o pagamento entra como título e movimento (o recibo sai pelo recebimento).
  const fin = await bridge(tenantId);
  if (fin) {
    const r = await bridgePayment(fin, { patientId: quote.patientId, quoteId: quote.id, amountCents: Math.round(parsed.data.amount * 100), methodName: parsed.data.method, notes: parsed.data.notes, paidOn: parsed.data.paidOn || null, expectedOpenCents });
    if (!r.ok) return { success: false, errors: { amount: [r.message] } };
    revalidatePath(`/orcamentos/${quoteId}`);
    revalidatePath('/orcamentos');
    revalidatePath(`/pacientes/${quote.patientId}`);
    revalidatePath('/financeiro', 'layout');
    return { success: true, paymentId: r.receiptGroupId };
  }

  // Trava os pagamentos do orçamento e confere o que falta: o clique duplo não grava duas vezes.
  const gravado = await getTenantClient(tenantId).$transaction(async (tx) => {
    const mudou = await checkQuoteOpenTx(tx, tenantId, quote.id, expectedOpenCents);
    if (mudou) return { ok: false as const, message: mudou };
    const payment = await tx.payment.create({
      data: {
        tenantId,
        patientId: quote.patientId,
        quoteId: quote.id,
        amount: parsed.data.amount,
        method: parsed.data.method || null,
        notes: parsed.data.notes || null,
        paidAt,
        createdById: userId,
      },
    });
    return { ok: true as const, payment };
  });
  if (!gravado.ok) return { success: false, errors: { amount: [gravado.message] } };
  const { payment } = gravado;

  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'CREATE', entity: 'Payment', entityId: payment.id },
  });

  revalidatePath(`/orcamentos/${quoteId}`);
  revalidatePath('/orcamentos');
  revalidatePath(`/pacientes/${quote.patientId}`);
  revalidatePath('/financeiro');
  return { success: true, paymentId: payment.id };
}

const formatBRLText = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);

export async function deleteQuotePayment(paymentId: string, quoteId: string): Promise<{ message: string } | void> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return;

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return;
  // Financeiro completo ligado: excluir é estornar (nada some do financeiro).
  const fin = await bridge(tenantId);
  if (fin) {
    const r = await bridgeDeletePayment(fin, paymentId);
    if (!r.ok) return { message: r.message };
    revalidatePath(`/orcamentos/${quoteId}`);
    revalidatePath('/orcamentos');
    revalidatePath('/financeiro', 'layout');
    return;
  }
  await prisma.payment.deleteMany({ where: { id: paymentId, tenantId, quoteId } });
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'DELETE', entity: 'Payment', entityId: paymentId },
  });
  revalidatePath(`/orcamentos/${quoteId}`);
  revalidatePath('/orcamentos');
  revalidatePath('/financeiro');
}

/** Clinic-side approval: marks the quote ACCEPTED so it counts in the financial
 *  totals (contratado / a receber) and the dashboard. */
export async function acceptQuote(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  const quote = await prisma.quote.findFirst({
    where: { id, tenantId },
    select: { status: true, patientId: true },
  });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado' };
  if (quote.status === 'ACCEPTED') return { ok: false, message: 'Este orçamento já está aprovado.' };
  if (quote.status === 'REJECTED') return { ok: false, message: 'Este orçamento foi recusado e não pode ser aprovado.' };

  // Só muda se ninguém aprovou no meio tempo: aprovar de novo não pode trocar a data da aprovação.
  // O pacote de sessões nasce junto: aprovado sem pacote deixaria a sessão ser cobrada de novo.
  const mudou = await prisma.$transaction(async (tx) => {
    const r = await tx.quote.updateMany({
      where: { id, tenantId, status: { in: ['DRAFT', 'SENT', 'VIEWED', 'EXPIRED'] } },
      data: { status: 'ACCEPTED', acceptedAt: new Date(), rejectedAt: null, rejectReason: null, updatedById: userId },
    });
    if (r.count) await createPackagesTx(tx, tenantId, id);
    return r;
  });
  if (mudou.count === 0) return { ok: false, message: 'Este orçamento acabou de mudar. Atualize a página.' };
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'ACCEPT', entity: 'Quote', entityId: id },
  });
  // Financeiro completo: o plano de pagamento vira títulos a receber.
  const fin = await bridge(tenantId);
  if (fin) await bridgeQuoteAccepted(fin, id);
  after(() => notifyCrm(tenantId, { type: 'quote.accepted', patientId: quote.patientId, quoteId: id }));
  after(() => timelineQuote(tenantId, id, 'quote.accepted', userId));

  revalidatePath('/orcamentos');
  revalidatePath(`/orcamentos/${id}`);
  revalidatePath('/financeiro');
  revalidatePath('/dashboard');
  revalidatePath(`/pacientes/${quote.patientId}`);
  return { ok: true };
}

/**
 * Volta o orçamento para rascunho, para editar e enviar de novo. Aprovado: sai
 * dos totais do financeiro. Enviado, visto, vencido ou recusado: o link deixa de
 * aceitar resposta até a clínica enviar outra vez.
 */
export async function reopenQuote(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  const quote = await prisma.quote.findFirst({
    where: { id, tenantId },
    select: { patientId: true, status: true },
  });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado' };

  if (quote.status === 'DRAFT') return { ok: false, message: 'Este orçamento já está em rascunho.' };
  const usado = await packageBlocksQuoteChange(prisma, tenantId, id);
  if (usado) return { ok: false, message: usado };

  // Só se a situação ainda é a que a gente leu: o paciente pode responder pelo link no meio tempo.
  const mudou = await prisma.quote.updateMany({
    where: { id, tenantId, status: quote.status },
    data: { status: 'DRAFT', sentAt: null, viewedAt: null, acceptedAt: null, rejectedAt: null, rejectReason: null, updatedById: userId },
  });
  if (mudou.count === 0) return { ok: false, message: 'Este orçamento acabou de mudar. Atualize a página.' };
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'REOPEN', entity: 'Quote', entityId: id },
  });
  if (quote.status === 'ACCEPTED') {
    await cancelPackagesTx(prisma, tenantId, id);
    // Financeiro completo: as parcelas que ainda não receberam nada são canceladas.
    const fin = await bridge(tenantId);
    if (fin) await bridgeQuoteReopened(fin, id);
    after(() => notifyCrm(tenantId, { type: 'quote.reopened', patientId: quote.patientId, quoteId: id }));
  }

  revalidatePath('/orcamentos');
  revalidatePath(`/orcamentos/${id}`);
  revalidatePath('/financeiro');
  revalidatePath('/dashboard');
  revalidatePath(`/pacientes/${quote.patientId}`);
  return { ok: true };
}

/**
 * Exclui o orçamento. Quando não pode (só leitura, perfil sem financeiro,
 * pagamento recebido no financeiro completo), devolve o motivo para a tela
 * mostrar, em vez de voltar para a lista como se tivesse excluído.
 */
export async function deleteQuote(id: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { tenantId, userId } = await requireTenant();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'financeiro');
  if (semAcesso) return { ok: false, message: semAcesso };
  const quote = await prisma.quote.findFirst({
    where: { id, tenantId },
    select: { patientId: true },
  });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado. Atualize a página.' };
  const usado = await packageBlocksQuoteChange(prisma, tenantId, id);
  if (usado) return { ok: false, message: usado };

  // Financeiro completo: orçamento com pagamento não se exclui (estorna primeiro);
  // sem pagamento, os títulos em aberto são cancelados junto.
  const fin = await bridge(tenantId);
  if (fin) {
    const recusa = await bridgeQuoteDeleting(fin, id);
    if (recusa) return { ok: false, message: recusa };
  }

  // Payments reference the quote with SetNull, so a bare delete would leave them
  // orphaned and still counted in the financial totals. Remove them together.
  await prisma.$transaction([
    prisma.payment.deleteMany({ where: { quoteId: id, tenantId } }),
    prisma.patientPackage.deleteMany({ where: { quoteId: id, tenantId } }),
    prisma.quote.delete({ where: { id, tenantId } }),
  ]);
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'DELETE', entity: 'Quote', entityId: id },
  });
  after(() => notifyCrm(tenantId, { type: 'quote.deleted', patientId: quote.patientId, quoteId: id }));

  revalidatePath('/orcamentos');
  revalidatePath('/financeiro');
  revalidatePath('/dashboard');
  revalidatePath(`/pacientes/${quote.patientId}`);
  return { ok: true };
}

// ─── Documentos (PDF) ──────────────────────────────────────────────────────────

const pad4 = (n: number) => String(n).padStart(4, '0');

/**
 * O orçamento com tudo o que os documentos precisam. Exige o perfil financeiro:
 * o PDF leva CPF e valores, e a rota que o serve é um GET que qualquer pessoa
 * logada na clínica consegue abrir pela barra de endereço.
 */
async function loadQuoteForDocument(id: string) {
  const { tenantId } = await requireTenant();
  if (await capabilityBlocked(tenantId, 'financeiro')) return null;

  const quote = await prisma.quote.findFirst({
    where: { id, tenantId },
    include: {
      items: { orderBy: { id: 'asc' } },
      professional: { select: { name: true, registration: true } },
    },
  });
  if (!quote) return null;

  const [clinic, patient, terms] = await Promise.all([
    loadClinicInfo(tenantId),
    loadPatientDocData(quote.patientId, tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { quoteTerms: true, contractTerms: true } }),
  ]);
  if (!patient) return null;

  const subtotal = Number(quote.subtotal);
  const total = Number(quote.total);
  const discountValue = Number(quote.discountValue);

  return {
    tenantId,
    quote,
    clinic,
    patient,
    terms,
    professional: quote.professional
      ? { name: quote.professional.name, registration: quote.professional.registration ?? undefined }
      : undefined,
    items: quote.items.map((it) => ({
      name: it.name,
      description: [it.description, itemPackageText(it)].filter(Boolean).join('. ') || undefined,
      quantity: it.quantity,
      unitPrice: Number(it.unitPrice),
      discountPercent: Number(it.discountPercent ?? 0),
      total: Number(it.total),
    })),
    subtotal,
    total,
    discountAmount: Math.max(0, Math.round((subtotal - total) * 100) / 100),
    discountLabel:
      discountValue > 0
        ? quote.discountType === 'PERCENT'
          ? `${discountValue.toLocaleString('pt-BR')}%`
          : undefined
        : undefined,
    payment: describePayment({
      total,
      downPayment: Number(quote.downPayment),
      installments: quote.installments,
      method: quote.paymentMethod,
    }),
  };
}

export async function getQuotePdfData(id: string): Promise<QuoteDocumentProps | null> {
  const d = await loadQuoteForDocument(id);
  if (!d) return null;

  return {
    clinic: d.clinic,
    patient: {
      name: d.patient.name,
      document: d.patient.cpf,
      phone: d.patient.phone,
      email: d.patient.email,
      controlNumber: d.patient.controlNumber,
    },
    professional: d.professional,
    quote: {
      code: `ORC-${pad4(d.quote.number)}`,
      issuedAt: instantDateBR(d.quote.createdAt),
      validUntil: wallDateBR(d.quote.validUntil),
      items: d.items,
      subtotal: d.subtotal,
      discountAmount: d.discountAmount,
      discountLabel: d.discountLabel,
      total: d.total,
      payment: d.payment,
      notes: d.quote.notes ?? undefined,
      terms: d.terms?.quoteTerms?.trim() || DEFAULT_QUOTE_TERMS,
      generatedAt: instantDateTimeBR(new Date()),
    },
  };
}

export async function getContractPdfData(id: string): Promise<ContractDocumentProps | null> {
  const d = await loadQuoteForDocument(id);
  if (!d) return null;

  const now = new Date();
  const registroDoTitulo = d.professional?.registration ?? d.clinic.technicalRegistration;

  return {
    clinic: d.clinic,
    patient: {
      name: d.patient.name,
      document: d.patient.cpf,
      maritalStatus: maritalStatusText(d.patient.maritalStatus),
      profession: d.patient.profession ?? undefined,
      birthDate: d.patient.birthDate ? wallDateBR(d.patient.birthDate) : undefined,
      address: d.patient.address,
      phone: d.patient.phone,
      email: d.patient.email,
      isMinor: isMinor(d.patient.birthDate, now),
    },
    professional: d.professional,
    contract: {
      // Mesmo número do orçamento: CTR-0042 é o contrato do ORC-0042, e
      // ninguém precisa de uma tabela para achar um a partir do outro.
      code: `CTR-${pad4(d.quote.number)}`,
      quoteCode: `ORC-${pad4(d.quote.number)}`,
      title: contractTitle(registroDoTitulo, await tenantSegment(d.tenantId)),
      items: d.items,
      subtotal: d.subtotal,
      discountAmount: d.discountAmount,
      discountLabel: d.discountLabel,
      total: d.total,
      totalText: valorPorExtenso(d.total),
      payment: d.payment,
      extraTerms: d.terms?.contractTerms ?? undefined,
      dateLong: instantDateLongBR(now),
      issuedAt: instantDateBR(now),
      generatedAt: instantDateTimeBR(now),
    },
  };
}

/** O que falta no cadastro para o contrato deste orçamento sair completo. */
export async function getContractGaps(id: string): Promise<DocumentGap[]> {
  await requireCapability('financeiro');
  const { tenantId } = await requireTenant();
  const quote = await prisma.quote.findFirst({
    where: { id, tenantId },
    select: { patientId: true },
  });
  if (!quote) return [];

  const [tenant, patient] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { document: true, address: true, city: true, technicalResponsible: true },
    }),
    prisma.patient.findFirst({
      where: { id: quote.patientId, tenantId },
      select: { cpfEncrypted: true, street: true },
    }),
  ]);

  return contractGaps({
    patientId: quote.patientId,
    clinic: tenant ?? {},
    patient: { hasCpf: Boolean(patient?.cpfEncrypted), hasAddress: Boolean(patient?.street) },
  });
}

const DEFAULT_VALID_DAYS = 30;
/** Hoje no fuso da clínica + 30 dias. Usar o dia UTC daria amanhã depois das 21h. */
export async function defaultValidUntil(): Promise<string> {
  const hoje = new Date(`${clinicToday()}T00:00:00Z`);
  return addDays(hoje, DEFAULT_VALID_DAYS).toISOString().slice(0, 10);
}
