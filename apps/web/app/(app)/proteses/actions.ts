'use server';

import { revalidatePath } from 'next/cache';
import { finContext, finWrite } from '@/fin/guard';
import { ensureFinanceSetup } from '@/fin/setup';
import { createTitlesTx } from '@/fin/titles';
import { addYears, dateToDay, dayToDate, isDay, type Day } from '@/lib/financeiro/dates';
import { fromCents, toCents } from '@/lib/financeiro/money';
import { VALID_TEETH } from '@/lib/odontogram';
import { isStage, isWorkType, labReport, moveProblem, workName, type LabRow, type Stage } from '@/lib/prosthetics';
import { linkInstallation, loadOrders, prostheticGate } from '@/lib/prosthetics-server';
import { signObject, storageEnabled } from '@/lib/storage';
import { clinicToday, wallClockTime } from '@/lib/tz';
import { dispatchProsthesisMessage } from '@/lib/whatsapp';
import { z } from '@/lib/zod';

/** Pedidos de prótese ao laboratório. Toda gravação passa por `prostheticGate`. */
export type OrderResult<T = undefined> = (T extends undefined ? { ok: true } : { ok: true; data: T }) | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });

const refresh = (patientId: string) => {
  revalidatePath('/proteses');
  revalidatePath(`/pacientes/${patientId}`);
};

const orderSchema = z.object({
  id: z.string().max(60).optional(),
  patientId: z.string().min(1, 'Escolha o paciente.').max(60),
  professionalId: z.string().min(1, 'Escolha o profissional.').max(60),
  labId: z.string().max(60).nullable(),
  quoteItemId: z.string().max(60).nullable().optional(),
  teeth: z.array(z.number().int().refine((n) => VALID_TEETH.has(n), 'Confira os dentes.')).max(52),
  workType: z.string().refine(isWorkType, 'Escolha o tipo de trabalho.'),
  workLabel: z.string().trim().max(60).nullable(),
  material: z.string().trim().max(60).nullable(),
  shade: z.string().trim().max(30).nullable(),
  dueOn: z.string().refine(isDay, 'Confira o prazo.').nullable(),
  notes: z.string().trim().max(1000).nullable(),
  /** Em branco (undefined) = quem salvou não vê valores: o custo fica como está. */
  costCents: z.number().int().min(0).max(99_999_999_99).nullable().optional(),
});
export type OrderInput = z.input<typeof orderSchema>;

export async function saveOrder(input: OrderInput): Promise<OrderResult<{ id: string }>> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  if (d.workType === 'OUTRO' && !d.workLabel) return fail('Escreva qual é o trabalho.');
  if (d.dueOn && d.dueOn > addYears(clinicToday(), 3)) return fail('Confira o ano do prazo.');

  const atual = d.id ? await db.prostheticOrder.findFirst({ where: { id: d.id, cancelledAt: null }, select: { patientId: true, labId: true, titleId: true, cost: true, dueOn: true, stage: true } }) : null;
  if (d.id && !atual) return fail('Pedido não encontrado.');
  if (atual && atual.patientId !== d.patientId) return fail('O paciente do pedido não muda. Cancele este e faça outro.');
  const [paciente, profissional, lab, item] = await Promise.all([
    db.patient.findFirst({ where: { id: d.patientId, deletedAt: null }, select: { id: true } }),
    db.professional.findFirst({ where: { id: d.professionalId }, select: { id: true } }),
    d.labId ? db.finContact.findFirst({ where: { id: d.labId, kind: 'LAB' }, select: { id: true } }) : null,
    d.quoteItemId ? db.quote.findFirst({ where: { patientId: d.patientId, status: 'ACCEPTED', items: { some: { id: d.quoteItemId } } }, select: { id: true } }) : null,
  ]);
  if (!paciente) return fail('Paciente não encontrado.');
  if (!profissional) return fail('Profissional não encontrado.');
  if (d.labId && !lab) return fail('Laboratório não encontrado.');
  if (d.quoteItemId && !item) return fail('Esse item precisa ser de um orçamento aprovado do paciente.');
  if (atual?.stage === 'AT_LAB' && (!d.labId || !d.dueOn)) return fail('O trabalho está no laboratório: deixe o laboratório e o prazo preenchidos.');

  const fin = d.costCents === undefined ? null : await finContext();
  const mudaCusto = d.costCents !== undefined && Boolean(fin?.can('fin_ver'));
  if (atual?.titleId && (await contaValendo(db, atual.titleId))) {
    const custoNovo = mudaCusto ? (d.costCents ?? 0) : toCents(atual.cost);
    if (custoNovo !== toCents(atual.cost) || d.labId !== atual.labId) return fail('Este pedido já tem conta a pagar. Cancele a conta no Financeiro antes de mudar o laboratório ou o custo.');
  }

  const data = {
    professionalId: d.professionalId,
    labId: d.labId,
    teeth: [...new Set(d.teeth)],
    workType: d.workType,
    workLabel: d.workType === 'OUTRO' ? d.workLabel : null,
    material: d.material || null,
    shade: d.shade || null,
    dueOn: d.dueOn ? dayToDate(d.dueOn) : null,
    notes: d.notes || null,
    ...(mudaCusto ? { cost: d.costCents ? fromCents(d.costCents) : null } : {}),
  };
  const hoje = clinicToday();
  const id = await db.$transaction(async (tx) => {
    let id = d.id;
    if (id) {
      await tx.prostheticOrder.update({ where: { id }, data });
      // O prazo mudou com o trabalho lá dentro: a ida atual guarda o novo.
      if (atual?.stage === 'AT_LAB' && d.dueOn !== (atual.dueOn && dateToDay(atual.dueOn))) {
        const ida = await tx.prostheticStage.findFirst({ where: { orderId: id, stage: 'AT_LAB' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
        if (ida) await tx.prostheticStage.update({ where: { id: ida.id }, data: { dueOn: data.dueOn } });
      }
    } else {
      id = (await tx.prostheticOrder.create({ data: { ...data, tenantId, patientId: d.patientId, quoteItemId: d.quoteItemId || null, createdById: userId }, select: { id: true } })).id;
      await tx.prostheticStage.create({ data: { tenantId, orderId: id, stage: 'TO_SEND', onDay: dayToDate(hoje), createdById: userId } });
    }
    await tx.auditLog.create({ data: { tenantId, userId, action: d.id ? 'UPDATE' : 'CREATE', entity: 'ProstheticOrder', entityId: id } });
    return id;
  });
  refresh(d.patientId);
  return { ok: true, data: { id } };
}

async function contaValendo(db: Extract<Awaited<ReturnType<typeof prostheticGate>>, { ok: true }>['ctx']['db'], titleId: string): Promise<boolean> {
  return (await db.financialTitle.count({ where: { id: titleId, status: { not: 'CANCELLED' } } })) > 0;
}

/** Cadastro rápido do laboratório, sem sair do pedido. O resto fica em Configurações, Clientes e fornecedores. */
export async function addLab(input: { name: string; phone?: string }): Promise<OrderResult<{ id: string; name: string }>> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const name = String(input.name ?? '').trim().slice(0, 120);
  if (name.length < 2) return fail('Escreva o nome do laboratório.');
  if (await db.finContact.findFirst({ where: { kind: 'LAB', name: { equals: name, mode: 'insensitive' } }, select: { id: true } })) return fail('Já existe um laboratório com esse nome.');
  const c = await db.finContact.create({ data: { tenantId, name, kind: 'LAB', personType: 'PJ', phone: input.phone?.trim().slice(0, 30) || null, createdById: userId }, select: { id: true, name: true } });
  await db.auditLog.create({ data: { tenantId, userId, action: 'CREATE', entity: 'FinContact', entityId: c.id } });
  return { ok: true, data: c };
}

export interface MoveInput {
  id: string;
  to: string;
  onDay?: string;
  dueOn?: string | null;
  labId?: string | null;
  note?: string;
}

export async function moveOrder(input: MoveInput): Promise<OrderResult<{ stage: Stage }>> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const to = String(input.to);
  if (!isStage(to)) return fail('Etapa desconhecida.');
  const hoje = clinicToday();
  const onDay = input.onDay ?? hoje;
  if (!isDay(onDay)) return fail('Confira a data.');
  const [p] = await loadOrders(db, { where: { id: String(input.id), cancelledAt: null }, showCost: false });
  if (!p) return fail('Pedido não encontrado.');
  const labId = to === 'AT_LAB' && input.labId !== undefined ? input.labId : p.labId;
  if (labId && labId !== p.labId && !(await db.finContact.findFirst({ where: { id: labId, kind: 'LAB' }, select: { id: true } }))) return fail('Laboratório não encontrado.');
  if (labId !== p.labId && p.payable) return fail('Este pedido já tem conta a pagar para o outro laboratório. Cancele a conta no Financeiro antes de trocar.');
  // Cada ida tem o prazo dela: na segunda, o da primeira já passou.
  const dueOn: Day | null = to === 'AT_LAB' ? (input.dueOn !== undefined ? input.dueOn : p.dueOn) : null;
  if (dueOn && !isDay(dueOn)) return fail('Confira o prazo.');
  const problema = moveProblem(p.stage, to, { hasLab: Boolean(labId), dueOn, onDay, today: hoje, lastDay: p.history.at(-1)?.onDay ?? null });
  if (problema) return fail(problema);

  const gravada = await db.prostheticOrder.findFirst({ where: { id: p.id }, select: { stage: true, updatedAt: true } });
  const ok = await db.$transaction(async (tx) => {
    // Duas pessoas no mesmo cartão: só a primeira mudança vale.
    const r = await tx.prostheticOrder.updateMany({
      where: { id: p.id, cancelledAt: null, stage: gravada!.stage, updatedAt: gravada!.updatedAt },
      data: {
        stage: to,
        ...(to === 'INSTALLED' ? {} : { installAppointmentId: null }),
        ...(to === 'AT_LAB' ? { labId, dueOn: dayToDate(dueOn!), notifiedAt: null } : {}),
      },
    });
    if (!r.count) return false;
    await tx.prostheticStage.create({ data: { tenantId, orderId: p.id, stage: to, onDay: dayToDate(onDay), dueOn: dueOn ? dayToDate(dueOn) : null, note: input.note?.trim().slice(0, 300) || null, createdById: userId } });
    await tx.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_STAGE', entity: 'ProstheticOrder', entityId: p.id, metadata: { de: p.stage, para: to } } });
    return true;
  });
  if (!ok) return fail('Este pedido mudou agora há pouco. Atualize a tela e tente de novo.');
  refresh(p.patientId);
  return { ok: true, data: { stage: to } };
}

/** Os horários já marcados deste paciente que podem ser a instalação. */
export async function installOptions(id: string): Promise<OrderResult<{ id: string; day: Day; time: string; professional: string; procedure: string | null }[]>> {
  const gate = await prostheticGate(false);
  if (!gate.ok) return gate;
  const { db } = gate.ctx;
  const p = await db.prostheticOrder.findFirst({ where: { id: String(id), cancelledAt: null }, select: { patientId: true } });
  if (!p) return fail('Pedido não encontrado.');
  const rows = await db.appointment.findMany({
    where: { patientId: p.patientId, status: { in: ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] }, startTime: { gte: dayToDate(clinicToday()) } },
    orderBy: { startTime: 'asc' },
    take: 10,
    select: { id: true, startTime: true, professional: { select: { name: true } }, procedure: { select: { name: true } } },
  });
  return { ok: true, data: rows.map((a) => ({ id: a.id, day: dateToDay(a.startTime), time: wallClockTime(a.startTime), professional: a.professional.name, procedure: a.procedure?.name ?? null })) };
}

export async function linkAppointment(id: string, appointmentId: string): Promise<OrderResult> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const r = await linkInstallation(gate.ctx.tenantId, gate.ctx.userId, String(id), String(appointmentId));
  if (r.ok) revalidatePath('/proteses');
  return r;
}

const ERROS: Record<string, string> = {
  'patient-opted-out': 'Este paciente pediu para não receber mensagens.',
  'patient-without-phone': 'O paciente não tem celular válido no cadastro.',
  'prosthesis-unavailable': 'Aguardando a Meta: mande o texto para aprovação em Configurações, Comunicação, parte Prótese chegou.',
  'booking-off': 'O texto leva o link para agendar, e o agendamento online está desligado. Ligue em Configurações, Agendamento online.',
};

/** "Sua prótese chegou". Uma vez a cada volta do laboratório. */
export async function notifyArrived(id: string): Promise<OrderResult> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const [p] = await loadOrders(db, { where: { id: String(id), cancelledAt: null }, showCost: false });
  if (!p) return fail('Pedido não encontrado.');
  if (p.stage !== 'RETURNED') return fail('O aviso sai quando o trabalho está em Voltou para a clínica.');
  // Marca antes de mandar: dois cliques não viram duas mensagens.
  const r = await db.prostheticOrder.updateMany({ where: { id: p.id, notifiedAt: null }, data: { notifiedAt: new Date() } });
  if (!r.count) return fail('O paciente já foi avisado.');
  const envio = await dispatchProsthesisMessage(tenantId, p.patientId, p.work).catch(() => ({ success: false as const, error: undefined }));
  if (!envio.success) {
    await db.prostheticOrder.updateMany({ where: { id: p.id }, data: { notifiedAt: null } });
    return fail(ERROS[envio.error ?? ''] ?? 'A mensagem não saiu. Veja o motivo em WhatsApp, Mensagens recentes.');
  }
  await db.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_NOTIFIED', entity: 'ProstheticOrder', entityId: p.id } });
  refresh(p.patientId);
  return { ok: true };
}

class TituloRecusado extends Error {}

/** O custo vira conta a pagar ao laboratório. */
export async function createLabPayable(id: string, dueDate: string): Promise<OrderResult> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const fin = await finWrite('fin_pagar');
  if (!fin.ok) return fin;
  const hoje = clinicToday();
  if (!isDay(dueDate) || dueDate > addYears(hoje, 3)) return fail('Confira o vencimento.');
  const p = await db.prostheticOrder.findFirst({ where: { id: String(id), cancelledAt: null }, select: { id: true, patientId: true, labId: true, cost: true, titleId: true, workType: true, workLabel: true, patient: { select: { controlNumber: true } } } });
  if (!p) return fail('Pedido não encontrado.');
  if (!p.labId) return fail('Escolha o laboratório do pedido.');
  if (!p.cost || toCents(p.cost) <= 0) return fail('Preencha o custo do laboratório no pedido.');
  if (p.titleId && (await contaValendo(db, p.titleId))) return fail('Este pedido já tem conta a pagar.');
  await ensureFinanceSetup(tenantId);
  const categoria = await db.financialCategory.findFirst({ where: { direction: 'PAYABLE', active: true, OR: [{ systemKey: 'laboratorio' }, { name: 'Laboratório e próteses' }] }, select: { id: true } });
  if (!categoria) return fail('Não achei a categoria Laboratório e próteses no financeiro. Lance a conta em Financeiro, Contas.');
  try {
    await db.$transaction(async (tx) => {
      const t = await createTitlesTx(tx, tenantId, userId, {
        direction: 'PAYABLE',
        categoryId: categoria.id,
        contactId: p.labId,
        issueDate: hoje,
        dueDate,
        amountCents: toCents(p.cost),
        // Sem o nome do paciente: a conta a pagar é vista por quem não vê o prontuário.
        description: `Prótese: ${workName(p.workType, p.workLabel)}, ficha nº ${p.patient.controlNumber}`,
      });
      if (!t.ok) throw new TituloRecusado(t.message);
      const r = await tx.prostheticOrder.updateMany({ where: { id: p.id, titleId: p.titleId }, data: { titleId: t.data.ids[0] } });
      if (!r.count) throw new TituloRecusado('Este pedido já tem conta a pagar.');
      await tx.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_PAYABLE', entity: 'ProstheticOrder', entityId: p.id } });
    });
  } catch (e) {
    if (e instanceof TituloRecusado) return fail(e.message);
    throw e;
  }
  refresh(p.patientId);
  return { ok: true };
}

export async function cancelOrder(id: string, reason: string): Promise<OrderResult> {
  const gate = await prostheticGate();
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const p = await db.prostheticOrder.findFirst({ where: { id: String(id), cancelledAt: null }, select: { patientId: true, titleId: true } });
  if (!p) return fail('Pedido não encontrado.');
  if (p.titleId && (await contaValendo(db, p.titleId))) return fail('Este pedido tem conta a pagar. Cancele a conta no Financeiro primeiro.');
  await db.prostheticOrder.update({ where: { id: String(id) }, data: { cancelledAt: new Date() } });
  await db.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_CANCELLED', entity: 'ProstheticOrder', entityId: String(id), metadata: { motivo: String(reason ?? '').trim().slice(0, 200) } } });
  refresh(p.patientId);
  return { ok: true };
}

export interface OrderFile {
  id: string;
  name: string;
  image: boolean;
  url: string | null;
}

/** Os anexos do pedido, com link que vale uma hora. Cada abertura fica no histórico. */
export async function orderFiles(id: string): Promise<OrderResult<{ files: OrderFile[]; canUpload: boolean }>> {
  const gate = await prostheticGate(false);
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const p = await db.prostheticOrder.findFirst({ where: { id: String(id) }, select: { files: { orderBy: { createdAt: 'asc' }, select: { id: true, filename: true, mimeType: true, bucketPath: true } } } });
  if (!p) return fail('Pedido não encontrado.');
  await db.auditLog.create({ data: { tenantId, userId, action: 'PROSTHETIC_VIEWED', entity: 'ProstheticOrder', entityId: String(id) } });
  const ligado = storageEnabled();
  const files = await Promise.all(p.files.map(async (f) => ({ id: f.id, name: f.filename, image: f.mimeType.startsWith('image/') && f.mimeType !== 'image/heic', url: ligado ? await signObject(f.bucketPath) : null })));
  return { ok: true, data: { files, canUpload: ligado } };
}

export interface LabReport {
  rows: LabRow[];
  showCost: boolean;
}

/** Os trabalhos enviados no período, por laboratório. */
export async function labReportAction(from: string, to: string): Promise<OrderResult<LabReport>> {
  const gate = await prostheticGate(false);
  if (!gate.ok) return gate;
  if (!isDay(from) || !isDay(to) || from > to) return fail('Confira o período.');
  const showCost = (await finContext())?.can('fin_ver') ?? false;
  const orders = await loadOrders(gate.ctx.db, { where: { cancelledAt: null, history: { some: { stage: 'AT_LAB', onDay: { gte: dayToDate(from), lte: dayToDate(to) } } } }, showCost });
  return { ok: true, data: { showCost, rows: labReport(orders.map((o) => ({ ...o, labName: o.lab ?? 'Sem laboratório' })), from, to, clinicToday()) } };
}
