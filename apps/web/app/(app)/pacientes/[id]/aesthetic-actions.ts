'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { Prisma } from '@clinicaiq/db';
import { INTEREST_AREAS, isMapView, lotBlocked, PLANES, readContraindications, SKIN_TYPES, TECHNIQUES } from '@/lib/aesthetic';
import { aestheticGate, concludeMap, lotInfo } from '@/lib/aesthetic-server';
import { refErrorMessage, refOutsideTenant } from '@/lib/owns';
import { recordPatientEvent } from '@/lib/patient-timeline';
import { clinicToday } from '@/lib/tz';
import { z } from '@/lib/zod';

/**
 * Ficha de avaliação estética e mapa de aplicação. Dado de saúde: toda ação
 * passa por `aestheticGate` (login, clínica de estética, bandeira, prontuário).
 */
type Result = { ok: true } | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });
const opcional = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));
const umDe = (lista: object, message: string) => z.string().refine((v) => Object.hasOwn(lista, v), message).nullable();

const assessmentSchema = z.object({
  professionalId: opcional(60),
  complaint: opcional(1000),
  goal: opcional(1000),
  phototype: z.number().int().min(1).max(6).nullable(),
  skinType: umDe(SKIN_TYPES, 'Escolha o tipo de pele.'),
  glogau: z.number().int().min(1).max(4).nullable(),
  areas: z.array(z.string()).max(INTEREST_AREAS.length),
  contraindications: z.record(z.string(), z.string()),
  notes: opcional(2000),
});
export type AssessmentInput = z.input<typeof assessmentSchema>;

/** Cada avaliação é uma linha nova: a anterior fica no histórico. */
export async function saveAssessment(patientId: string, input: AssessmentInput): Promise<Result> {
  const gate = await aestheticGate('avaliacao_estetica');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = assessmentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  const fora = await refOutsideTenant(tenantId, { patientId, professionalId: d.professionalId });
  if (fora) return fail(refErrorMessage(fora));
  const areas = INTEREST_AREAS.filter((a) => d.areas.includes(a));
  const contra = readContraindications(d.contraindications);
  if (!d.complaint && !d.goal && !d.notes && !d.phototype && !d.skinType && !d.glogau && !areas.length && !Object.keys(contra).length) return fail('Preencha ao menos um campo da avaliação.');

  const a = await db.aestheticAssessment.create({
    data: {
      tenantId,
      patientId,
      professionalId: d.professionalId || null,
      complaint: d.complaint || null,
      goal: d.goal || null,
      phototype: d.phototype,
      skinType: d.skinType,
      glogau: d.glogau,
      areas,
      contraindications: contra,
      notes: d.notes || null,
      createdById: userId,
    },
    select: { id: true },
  });
  await db.auditLog.create({ data: { tenantId, userId, action: 'CREATE', entity: 'AestheticAssessment', entityId: a.id } });
  after(() => recordPatientEvent(tenantId, patientId, 'assessment.created', 'Ficha de avaliação preenchida', { actorId: userId, refType: 'assessment', refId: a.id }));
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

const mil = z.number().int().min(0).max(1000);
const pointSchema = z.object({
  view: z.string().refine(isMapView, 'Desenho inválido.'),
  shape: z.enum(['POINT', 'AREA']),
  x: mil,
  y: mil,
  radius: z.number().int().min(10).max(400).nullable(),
  region: z.string().trim().max(80).nullable(),
  lotId: z.string().min(1, 'Escolha o produto e o lote do ponto.').max(60),
  /** Em centésimos. */
  quantity: z.number().int().min(1, 'Informe a quantidade de cada ponto.').max(999_999_900),
  plane: umDe(PLANES, 'Escolha o plano.'),
  technique: umDe(TECHNIQUES, 'Escolha a técnica.'),
  note: z.string().trim().max(200).nullable(),
});
const mapSchema = z.object({
  title: z.string().trim().min(2, 'Dê um nome ao mapa.').max(80),
  appointmentId: opcional(60),
  professionalId: opcional(60),
  notes: opcional(2000),
  points: z.array(pointSchema).max(300, 'O mapa vai até 300 pontos.'),
});
export type MapInput = z.input<typeof mapSchema>;

/** Salva o rascunho do mapa. O nome do produto, a unidade e o lote vêm do banco, não da tela. */
export async function saveMap(patientId: string, mapId: string | null, input: MapInput): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const gate = await aestheticGate('mapa_aplicacao');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  const parsed = mapSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confira os campos.');
  const d = parsed.data;
  const fora = await refOutsideTenant(tenantId, { patientId, professionalId: d.professionalId });
  if (fora) return fail(refErrorMessage(fora));
  if (d.appointmentId && !(await db.appointment.findFirst({ where: { id: d.appointmentId, patientId }, select: { id: true } }))) return fail('Atendimento não encontrado.');

  const ids = [...new Set(d.points.map((p) => p.lotId))];
  const [lotes, antes] = await Promise.all([
    db.productLot.findMany({ where: { id: { in: ids } }, include: { product: { select: { name: true, unit: true, openDays: true } } } }),
    mapId ? db.applicationPoint.findMany({ where: { mapId }, select: { lotId: true } }) : [],
  ]);
  const jaUsados = new Set(antes.map((p) => p.lotId));
  const porId = new Map(lotes.map((l) => [l.id, l]));
  for (const id of ids) {
    const l = porId.get(id);
    if (!l) return fail('Um dos lotes não foi encontrado.');
    // O lote que já estava no rascunho pode ter vencido depois: aí quem barra é a conclusão.
    const impedido = jaUsados.has(id) ? null : lotBlocked(lotInfo(l), l.product.openDays, clinicToday());
    if (impedido) return fail(`O lote ${l.number} de ${l.product.name} ${impedido}.`);
  }

  const dados = { title: d.title, appointmentId: d.appointmentId || null, professionalId: d.professionalId || null, notes: d.notes || null };
  const id = await db.$transaction(async (tx) => {
    let alvo = mapId;
    if (alvo) {
      const r = await tx.applicationMap.updateMany({ where: { id: alvo, patientId, status: 'DRAFT' }, data: dados });
      if (!r.count) return null;
      await tx.applicationPoint.deleteMany({ where: { mapId: alvo } });
    } else {
      alvo = (await tx.applicationMap.create({ data: { ...dados, tenantId, patientId, createdById: userId }, select: { id: true } })).id;
      await tx.auditLog.create({ data: { tenantId, userId, action: 'CREATE', entity: 'ApplicationMap', entityId: alvo } });
    }
    const mapa = alvo;
    await tx.applicationPoint.createMany({
      data: d.points.map((p, order) => {
        const l = porId.get(p.lotId)!;
        return { ...p, tenantId, mapId: mapa, order, radius: p.shape === 'AREA' ? (p.radius ?? 80) : null, quantity: new Prisma.Decimal(p.quantity).div(100), productName: l.product.name, unit: l.product.unit, lotNumber: l.number };
      }),
    });
    return mapa;
  });
  if (!id) return fail('Este mapa já foi concluído e não muda mais.');
  return { ok: true, id };
}

export async function deleteDraftMap(patientId: string, mapId: string): Promise<Result> {
  const gate = await aestheticGate('mapa_aplicacao');
  if (!gate.ok) return gate;
  const { db, tenantId, userId } = gate.ctx;
  // Mapa concluído é prontuário e tem baixa de lote: não se apaga.
  const r = await db.applicationMap.deleteMany({ where: { id: mapId, patientId, status: 'DRAFT' } });
  if (!r.count) return fail('Só o rascunho pode ser excluído.');
  await db.auditLog.create({ data: { tenantId, userId, action: 'DELETE', entity: 'ApplicationMap', entityId: mapId } });
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

export async function concludeMapAction(mapId: string): Promise<Result> {
  const gate = await aestheticGate('mapa_aplicacao');
  if (!gate.ok) return gate;
  const { tenantId, userId } = gate.ctx;
  const r = await concludeMap(gate.ctx, mapId);
  if (!r.ok) return r;
  after(() => recordPatientEvent(tenantId, r.patientId, 'evolution.created', 'Mapa de aplicação concluído', { actorId: userId, refType: 'evolution', refId: r.evolutionId }));
  revalidatePath(`/pacientes/${r.patientId}`);
  revalidatePath('/produtos');
  return { ok: true };
}
