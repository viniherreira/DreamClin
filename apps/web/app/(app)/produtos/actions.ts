'use server';

import { revalidatePath } from 'next/cache';
import { Prisma } from '@clinicaiq/db';
import { finWrite } from '@/fin/guard';
import { ensureFinanceSetup } from '@/fin/setup';
import { createTitlesTx } from '@/fin/titles';
import { isProductKind, lotBalance, parseQuantity, toCentesimos, UNITS } from '@/lib/aesthetic';
import { aestheticGate, lotInfo } from '@/lib/aesthetic-server';
import { addYears, dayToDate, isDay } from '@/lib/financeiro/dates';
import { clinicToday, instantDateTimeBR } from '@/lib/tz';
import { z } from '@/lib/zod';

/**
 * Produtos e lotes da clínica de estética. A baixa do lote não passa por aqui:
 * ela acontece ao concluir o mapa de aplicação (`lib/aesthetic-server.ts`).
 */
export type ProductResult<T = undefined> = (T extends undefined ? { ok: true } : { ok: true; data: T }) | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });
const decimal = (cent: number) => new Prisma.Decimal(cent).div(100);

const productSchema = z.object({
  id: z.string().max(60).optional(),
  name: z.string().trim().min(2, 'Dê um nome ao produto.').max(80),
  brand: z.string().trim().max(60).optional().or(z.literal('')),
  kind: z.string().refine(isProductKind, 'Escolha o tipo.'),
  unit: z.string().refine((u) => (UNITS as readonly string[]).includes(u), 'Escolha a unidade.'),
  yieldPerPackage: z.string().trim().max(12).optional().or(z.literal('')),
  openDays: z.number().int().min(1, 'O prazo depois de aberto vai de 1 a 730 dias.').max(730, 'O prazo depois de aberto vai de 1 a 730 dias.').nullable(),
  lowBalance: z.string().trim().max(12).optional().or(z.literal('')),
});
export type ProductInput = z.input<typeof productSchema>;

export async function saveProduct(input: ProductInput): Promise<ProductResult<{ id: string }>> {
  const gate = await aestheticGate('produtos_lotes');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  const rende = d.yieldPerPackage ? parseQuantity(d.yieldPerPackage) : null;
  if (d.yieldPerPackage && rende === null) return fail('Confira quanto rende a embalagem.');
  const baixo = d.lowBalance ? parseQuantity(d.lowBalance) : null;
  if (d.lowBalance && baixo === null) return fail('Confira a quantidade do aviso de saldo baixo.');

  const data = {
    name: d.name,
    brand: d.brand || null,
    kind: d.kind,
    unit: d.unit,
    yieldPerPackage: rende === null ? null : decimal(rende),
    openDays: d.openDays,
    lowBalance: baixo === null ? null : decimal(baixo),
  };
  let id = d.id;
  if (id) {
    const atual = await db.aestheticProduct.findFirst({ where: { id }, select: { unit: true, _count: { select: { lots: true } } } });
    if (!atual) return fail('Produto não encontrado.');
    // Trocar "U" por "mL" mudaria o sentido do saldo e do que já foi aplicado.
    if (atual.unit !== d.unit && atual._count.lots > 0) return fail('A unidade não muda depois que o produto tem lote. Cadastre outro produto.');
    await db.aestheticProduct.update({ where: { id }, data });
  } else {
    id = (await db.aestheticProduct.create({ data: { ...data, tenantId, createdById: userId }, select: { id: true } })).id;
  }
  await db.auditLog.create({ data: { tenantId, userId, action: d.id ? 'UPDATE' : 'CREATE', entity: 'AestheticProduct', entityId: id } });
  revalidatePath('/produtos');
  return { ok: true, data: { id } };
}

/** Tira o produto da lista de escolha (ou devolve). O que já foi aplicado continua no histórico. */
export async function setProductActive(id: string, active: boolean): Promise<ProductResult> {
  const gate = await aestheticGate('produtos_lotes');
  if (!gate.ok) return gate;
  const r = await gate.ctx.db.aestheticProduct.updateMany({ where: { id }, data: { active: Boolean(active) } });
  if (!r.count) return fail('Produto não encontrado.');
  revalidatePath('/produtos');
  return { ok: true };
}

const dia = z.string().refine(isDay, 'Confira as datas.');
const lotSchema = z.object({
  productId: z.string().min(1).max(60),
  number: z.string().trim().min(1, 'Escreva o número do lote.').max(40),
  expiresOn: dia,
  receivedOn: dia,
  quantity: z.string().trim().min(1, 'Informe a quantidade.').max(12),
  payable: z.object({ amountCents: z.number().int().min(1, 'Informe o valor da compra.').max(99_999_999_99), dueDate: dia }).nullable(),
});
export type LotInput = z.input<typeof lotSchema>;

/** Entrada de um lote e, se a pessoa quiser, a conta a pagar da compra. */
export async function addLot(input: LotInput): Promise<ProductResult> {
  const gate = await aestheticGate('produtos_lotes');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = lotSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  const hoje = clinicToday();
  const quantidade = parseQuantity(d.quantity);
  if (quantidade === null) return fail('Confira a quantidade recebida.');
  if (d.receivedOn > hoje) return fail('A data de entrada não pode ser no futuro.');
  if (d.expiresOn < d.receivedOn) return fail('Este lote já estava vencido na entrada. Confira a validade.');
  if (d.expiresOn > addYears(hoje, 20)) return fail('Confira o ano da validade.');
  const produto = await db.aestheticProduct.findFirst({ where: { id: d.productId }, select: { id: true, name: true } });
  if (!produto) return fail('Produto não encontrado.');
  const numero = d.number.toUpperCase();
  if (await db.productLot.findFirst({ where: { productId: produto.id, number: numero }, select: { id: true } })) {
    return fail(`O lote ${numero} já está neste produto. Para somar mais embalagens, edite a quantidade recebida dele.`);
  }

  let categoria: string | null = null;
  if (d.payable) {
    const fin = await finWrite('fin_pagar');
    if (!fin.ok) return fin;
    await ensureFinanceSetup(tenantId);
    const c = await db.financialCategory.findFirst({ where: { direction: 'PAYABLE', active: true, OR: [{ systemKey: 'materiais' }, { name: 'Materiais e insumos' }] }, select: { id: true } });
    if (!c) return fail('Não achei a categoria Materiais e insumos no financeiro. Salve o lote sem a conta e lance a compra em Contas.');
    categoria = c.id;
  }

  try {
    await db.$transaction(async (tx) => {
      const lote = await tx.productLot.create({
        data: { tenantId, productId: produto.id, number: numero, expiresOn: dayToDate(d.expiresOn), receivedOn: dayToDate(d.receivedOn), received: decimal(quantidade), createdById: userId },
        select: { id: true },
      });
      if (d.payable && categoria) {
        const t = await createTitlesTx(tx, tenantId, userId, {
          direction: 'PAYABLE',
          categoryId: categoria,
          issueDate: d.receivedOn,
          dueDate: d.payable.dueDate,
          amountCents: d.payable.amountCents,
          description: `${produto.name}, lote ${numero}`,
        });
        if (!t.ok) throw new TituloRecusado(t.message);
        await tx.productLot.update({ where: { id: lote.id }, data: { titleId: t.data.ids[0] } });
      }
      await tx.auditLog.create({ data: { tenantId, userId, action: 'CREATE', entity: 'ProductLot', entityId: lote.id } });
    });
  } catch (e) {
    if (e instanceof TituloRecusado) return fail(e.message);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return fail(`O lote ${numero} já está neste produto.`);
    throw e;
  }
  revalidatePath('/produtos');
  return { ok: true };
}

class TituloRecusado extends Error {}

const editSchema = z.object({ id: z.string().min(1).max(60), expiresOn: dia, openedOn: dia.nullable(), quantity: z.string().trim().min(1, 'Informe a quantidade.').max(12) });

/** Corrige validade, abertura e quantidade recebida. O que já foi aplicado não muda. */
export async function updateLot(input: z.input<typeof editSchema>): Promise<ProductResult> {
  const gate = await aestheticGate('produtos_lotes');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  const recebido = parseQuantity(d.quantity);
  if (recebido === null) return fail('Confira a quantidade recebida.');
  if (d.openedOn && d.openedOn > clinicToday()) return fail('A abertura não pode ser no futuro.');
  const lote = await db.productLot.findFirst({ where: { id: d.id } });
  if (!lote) return fail('Lote não encontrado.');
  if (recebido < toCentesimos(lote.used)) return fail('A quantidade recebida não pode ficar menor do que já foi aplicado.');
  // Confere de novo na gravação: uma aplicação pode ter baixado o lote agora.
  const r = await db.productLot.updateMany({
    where: { id: d.id, used: { lte: decimal(recebido) } },
    data: { expiresOn: dayToDate(d.expiresOn), openedOn: d.openedOn ? dayToDate(d.openedOn) : null, received: decimal(recebido) },
  });
  if (!r.count) return fail('O saldo mudou agora há pouco. Abra de novo e confira.');
  await db.auditLog.create({
    data: { tenantId, userId, action: 'UPDATE', entity: 'ProductLot', entityId: d.id, metadata: { recebidoAntes: toCentesimos(lote.received) / 100, recebidoDepois: recebido / 100 } },
  });
  revalidatePath('/produtos');
  return { ok: true };
}

/** Descarta o que sobrou do lote (ou desfaz). Descartado não aparece para aplicar. */
export async function setLotDiscarded(id: string, discarded: boolean, reason = ''): Promise<ProductResult> {
  const gate = await aestheticGate('produtos_lotes');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const motivo = String(reason).trim().slice(0, 200);
  const r = await db.productLot.updateMany({ where: { id, discardedAt: discarded ? null : { not: null } }, data: discarded ? { discardedAt: new Date(), discardReason: motivo || null } : { discardedAt: null, discardReason: null } });
  if (!r.count) return fail('Lote não encontrado.');
  await db.auditLog.create({ data: { tenantId, userId, action: discarded ? 'LOT_DISCARDED' : 'LOT_RESTORED', entity: 'ProductLot', entityId: id } });
  revalidatePath('/produtos');
  return { ok: true };
}

export interface LotTrace {
  number: string;
  product: string;
  unit: string;
  /** Em centésimos. */
  balance: number;
  rows: { patientId: string; patient: string; controlNumber: number; at: string; quantity: number }[];
}

/** Quem recebeu o lote. É dado de saúde: fica registrado quem consultou. */
export async function lotTrace(id: string): Promise<ProductResult<LotTrace>> {
  const gate = await aestheticGate('produtos_lotes', false);
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const lote = await db.productLot.findFirst({
    where: { id },
    include: {
      product: { select: { name: true, unit: true } },
      usages: { where: { tenantId }, orderBy: { usedAt: 'desc' }, select: { quantity: true, usedAt: true, patient: { select: { id: true, name: true, controlNumber: true } } } },
    },
  });
  if (!lote) return fail('Lote não encontrado.');
  await db.auditLog.create({ data: { tenantId, userId, action: 'LOT_TRACE_VIEWED', entity: 'ProductLot', entityId: id } });
  return {
    ok: true,
    data: {
      number: lote.number,
      product: lote.product.name,
      unit: lote.product.unit,
      balance: lotBalance(lotInfo(lote)),
      rows: lote.usages.map((u) => ({ patientId: u.patient.id, patient: u.patient.name, controlNumber: u.patient.controlNumber, at: instantDateTimeBR(u.usedAt), quantity: toCentesimos(u.quantity) })),
    },
  };
}
