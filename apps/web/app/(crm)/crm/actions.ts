'use server';

import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from '@/lib/zod';
import { parseFieldInput } from '@/crm/custom-fields';
import { setLeadFields } from '@/crm/lead-fields';
import { guardCrmAction } from '@/crm/guard';
import { deleteBlocked, guardLead } from '@/crm/scope';
import { createLead, moveLead, OPEN_LEAD, softDeleteLead } from '@/crm/leads';
import { countLeads, effectiveStatus, loadColumnLeads, parseFilters, parseListParams, statusWhere } from '@/crm/board-data';
import { hasPeriod } from '@/crm/period';
import { findOpenLeadByPhone, findPatientByPhone } from '@/crm/duplicates';
import { isValidPhone } from '@/crm/phone';
import { runDueAutomations } from '@/crm/stage-automations';
import type { BoardLead } from '@/crm/types';

export type ActionResult = { ok: true } | { ok: false; message: string };

export type CreateLeadResult =
  | { ok: true; leadId: string; linkedPatient: string | null }
  | { ok: false; message: string; fieldErrors?: Record<string, string> }
  | { ok: false; duplicate: { leadId: string; name: string } };

const SOURCES = ['WHATSAPP', 'INDICACAO', 'INSTAGRAM', 'FACEBOOK', 'GOOGLE', 'SITE', 'MANUAL', 'OUTRO'] as const;

const newLeadSchema = z.object({
  name: z.string().trim().min(2, 'Escreva o nome.').max(120),
  phone: z.string().trim().refine(isValidPhone, 'Telefone com DDD, por exemplo (11) 98765-4321.'),
  title: z.string().trim().max(120).optional().nullable(),
  email: z.union([z.literal(''), z.string().trim().email('E-mail inválido.')]).optional().nullable(),
  source: z.enum(SOURCES).optional(),
  interestProcedureId: z.string().optional().nullable(),
  estimatedValue: z.number().nonnegative().max(10_000_000).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  stageId: z.string().optional().nullable(),
  /** Criar mesmo havendo um lead aberto com o mesmo telefone. */
  force: z.boolean().optional(),
  /** Campos personalizados: { [fieldId]: valor }. */
  fields: z.record(z.string(), z.unknown()).optional(),
});

export type NewLeadForm = z.input<typeof newLeadSchema>;

export async function createLeadAction(input: NewLeadForm): Promise<CreateLeadResult> {
  const g = await guardCrmAction('crm');
  if (!g.ok) return { ok: false, message: g.message };
  if (g.rights.leads.create === 'none') return { ok: false, message: 'Seu cargo no CRM não permite criar negócios.' };

  const parsed = newLeadSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      Object.entries(parsed.error.flatten().fieldErrors).map(([k, v]) => [k, v?.[0] ?? '']),
    );
    return { ok: false, message: 'Confira os campos destacados.', fieldErrors };
  }
  const d = parsed.data;

  // Ids que vêm da tela precisam ser desta clínica.
  const [procedimento, responsavel] = await Promise.all([
    d.interestProcedureId ? g.db.procedure.findFirst({ where: { id: d.interestProcedureId }, select: { id: true } }) : null,
    d.assignedToId ? g.db.user.findFirst({ where: { id: d.assignedToId, active: true }, select: { id: true } }) : null,
  ]);
  if (d.interestProcedureId && !procedimento) return { ok: false, message: 'Procedimento não encontrado.' };
  if (d.assignedToId && !responsavel) return { ok: false, message: 'Responsável não encontrado.' };

  // Campos personalizados conferidos antes de criar: um valor errado não deixa lead pela metade.
  const campos = Object.fromEntries(Object.entries(d.fields ?? {}).slice(0, 50));
  if (Object.keys(campos).length) {
    const defs = await g.db.leadField.findMany({
      where: { id: { in: Object.keys(campos) }, active: true },
      select: { id: true, name: true, type: true, options: true, showOnCard: true, active: true },
    });
    for (const [id, valor] of Object.entries(campos)) {
      const def = defs.find((x) => x.id === id);
      if (!def) return { ok: false, message: 'Um dos campos não existe mais.' };
      const p = parseFieldInput(def, valor);
      if (!p.ok) return { ok: false, message: p.message };
    }
  }

  if (!d.force) {
    const dup = await findOpenLeadByPhone(g.db, g.tenantId, d.phone);
    if (dup) return { ok: false, duplicate: { leadId: dup.id, name: dup.name } };
  }

  // Telefone de paciente: o lead já nasce ligado à ficha.
  const paciente = await findPatientByPhone(g.db, g.tenantId, d.phone);

  const r = await createLead(g.db, g, {
    name: paciente?.name ?? d.name,
    phone: d.phone,
    title: d.title,
    email: d.email || null,
    source: d.source,
    interestProcedureId: d.interestProcedureId || null,
    estimatedValueCents: d.estimatedValue != null ? Math.round(d.estimatedValue * 100) : null,
    assignedToId: d.assignedToId === undefined ? g.userId : d.assignedToId || null,
    patientId: paciente?.id ?? null,
    stageId: d.stageId || null,
  });
  if (!r.ok) return r;
  // Já conferidos acima; nascem com o lead, sem entrar no histórico como mudança.
  if (Object.keys(campos).length) await setLeadFields(g.db, g, r.leadId, campos, { history: false });

  revalidatePath('/crm');
  after(() => runDueAutomations(new Date(), { tenantId: g.tenantId }));
  return { ok: true, leadId: r.leadId, linkedPatient: paciente?.name ?? null };
}

const moveSchema = z.object({
  leadId: z.string().min(1),
  stageId: z.string().min(1),
  index: z.number().int().min(0).max(10_000).optional(),
  /** Vizinhos na coluna como a pessoa vê; valem mais que o índice. */
  beforeLeadId: z.string().min(1).optional(),
  afterLeadId: z.string().min(1).optional(),
  lostReasonId: z.string().optional().nullable(),
});

export async function moveLeadAction(input: z.input<typeof moveSchema>): Promise<ActionResult> {
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Movimento inválido.' };
  const g = await guardLead('crm', parsed.data.leadId);
  if (!g.ok) return g;

  const r = await moveLead(g.db, g, parsed.data.leadId, parsed.data);
  if (r.ok) {
    revalidatePath('/crm');
    // Automações "na hora" da etapa nova saem já, sem esperar o relógio.
    after(() => runDueAutomations(new Date(), { tenantId: g.tenantId }));
  }
  return r;
}

export async function deleteLeadAction(leadId: string): Promise<ActionResult> {
  const g = await guardCrmAction('crm');
  if (!g.ok) return g;
  const bloqueio = await deleteBlocked(g, leadId);
  if (bloqueio) return { ok: false, message: bloqueio };
  const r = await softDeleteLead(g.db, g, leadId);
  if (r.ok) revalidatePath('/crm');
  return r;
}

/**
 * Quantos leads a busca vai mostrar: o painel de filtros conta enquanto a
 * pessoa mexe, antes do "Aplicar". Só lê.
 */
export async function countLeadsAction(
  params: Record<string, string>,
  view: 'quadro' | 'lista',
): Promise<{ ok: true; count: number } | { ok: false; message: string }> {
  const g = await guardCrmAction('crm', { write: false });
  if (!g.ok) return g;
  const sp: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {}).slice(0, 30)) if (typeof v === 'string') sp[k] = v.slice(0, 200);
  const f = parseFilters(sp);
  // Período de fechamento sai do quadro e vai para a lista (só ela tem fechados).
  const fechados = f.periodo.field === 'fechado' && hasPeriod(f.periodo);
  const situacao = view === 'quadro' && !fechados ? OPEN_LEAD : statusWhere(effectiveStatus(parseListParams(sp).status, f));
  return { ok: true, count: await countLeads(g, f, situacao) };
}

const columnSchema = z.object({
  stageId: z.string().min(1).max(40),
  skip: z.number().int().min(0).max(100_000),
});

/**
 * Mais cards de uma coluna do quadro: chamado quando a pessoa rola até o fim
 * dela. Os filtros são os da página (`params`), e o funil é o da etapa. Só lê.
 */
export async function loadColumnAction(
  input: z.input<typeof columnSchema>,
  params: Record<string, string>,
): Promise<{ ok: true; leads: BoardLead[] } | { ok: false; message: string }> {
  const g = await guardCrmAction('crm', { write: false });
  if (!g.ok) return g;
  const p = columnSchema.safeParse(input);
  if (!p.success) return { ok: false, message: 'Coluna inválida.' };
  const etapa = await g.db.pipelineStage.findFirst({ where: { id: p.data.stageId }, select: { pipelineId: true } });
  if (!etapa) return { ok: false, message: 'Essa etapa não existe mais. Atualize a página.' };
  const sp: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {}).slice(0, 30)) if (typeof v === 'string') sp[k] = v.slice(0, 200);
  const f = { ...parseFilters(sp), funil: etapa.pipelineId };
  return { ok: true, leads: await loadColumnLeads(g, f, p.data.stageId, p.data.skip) };
}
