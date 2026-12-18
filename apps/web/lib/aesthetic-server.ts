import 'server-only';

import { getTenantClient, Prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { capabilityBlocked, hasCapability, writeBlocked } from './access';
import { contraindicationAlerts, lotBalance, lotBlocked, toCentesimos, usageByLot, quantityText, evolutionFromMap, type LotInfo, type MapPoint, type MapView } from './aesthetic';
import { aestheticToolsEnabled } from './feature-flags';
import { dateToDay, dayToDate, type Day } from './financeiro/dates';
import { currentAccess } from './guard';
import { hasFeature, type SegmentFeature } from './segment';
import { segmentBlocked, tenantSegment } from './segment-server';
import { clinicToday } from './tz';

/**
 * A porta das ferramentas de estética. Tudo aqui é dado de saúde: só passa quem
 * vê o prontuário, na clínica de estética, com a bandeira ligada. Quem grava
 * também precisa de uma conta que possa gravar.
 */
export interface AestheticContext {
  tenantId: string;
  userId: string;
  db: TenantPrismaClient;
}
export type AestheticGate = { ok: true; ctx: AestheticContext } | { ok: false; message: string };

export async function aestheticGate(feature: SegmentFeature, write = true): Promise<AestheticGate> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Entre de novo.' };
  const { tenantId, userId } = acesso;
  if (!(await aestheticToolsEnabled(tenantId))) return { ok: false, message: 'Função ainda não liberada para esta clínica.' };
  const bloqueio = (await segmentBlocked(tenantId, feature)) ?? (write ? await writeBlocked(tenantId) : null) ?? (await capabilityBlocked(tenantId, 'prontuario'));
  if (bloqueio) return { ok: false, message: bloqueio };
  return { ok: true, ctx: { tenantId, userId, db: getTenantClient(tenantId) } };
}

/** A clínica tem as ferramentas de estética ligadas? (menu, abas e avisos) */
export async function hasAestheticTools(tenantId: string): Promise<boolean> {
  return hasFeature(await tenantSegment(tenantId), 'avaliacao_estetica') && (await aestheticToolsEnabled(tenantId));
}

/** Os alertas da última ficha de avaliação, para quem vê o prontuário. */
export async function assessmentAlerts(tenantId: string, patientId: string): Promise<{ key: string; text: string }[]> {
  if (!(await hasAestheticTools(tenantId)) || !(await hasCapability(tenantId, 'prontuario'))) return [];
  const ultima = await getTenantClient(tenantId).aestheticAssessment.findFirst({ where: { patientId }, orderBy: { createdAt: 'desc' }, select: { contraindications: true } });
  return contraindicationAlerts(ultima?.contraindications);
}

type LotRow = { expiresOn: Date; openedOn: Date | null; discardedAt: Date | null; received: Prisma.Decimal; used: Prisma.Decimal };

/** Linha do banco no formato das regras (dias e centésimos). */
export const lotInfo = (l: LotRow): LotInfo => ({
  expiresOn: dateToDay(l.expiresOn),
  openedOn: l.openedOn ? dateToDay(l.openedOn) : null,
  discarded: Boolean(l.discardedAt),
  received: toCentesimos(l.received),
  used: toCentesimos(l.used),
});

type PointRow = {
  view: string; shape: string; x: number; y: number; radius: number | null; region: string | null; productName: string; lotId: string | null; lotNumber: string | null;
  quantity: Prisma.Decimal; unit: string; plane: string | null; technique: string | null; note: string | null;
};

export const mapPoint = (p: PointRow): MapPoint => ({
  view: p.view as MapView,
  shape: p.shape === 'AREA' ? 'AREA' : 'POINT',
  x: p.x,
  y: p.y,
  radius: p.radius,
  region: p.region,
  productName: p.productName,
  lotId: p.lotId,
  lotNumber: p.lotNumber,
  quantity: toCentesimos(p.quantity),
  unit: p.unit,
  plane: p.plane,
  technique: p.technique,
  note: p.note,
});

export const POINT_SELECT = {
  view: true, shape: true, x: true, y: true, radius: true, region: true, productName: true, lotId: true, lotNumber: true,
  quantity: true, unit: true, plane: true, technique: true, note: true,
} as const;

/** Erro que desfaz a transação e vira frase na tela. */
class Recusa extends Error {}

/**
 * Conclui o mapa: confere os lotes, baixa a quantidade, guarda quem recebeu e
 * escreve a evolução. Tudo numa transação: ou vale tudo, ou nada muda.
 */
export async function concludeMap(ctx: AestheticContext, mapId: string, today: Day = clinicToday()): Promise<{ ok: true; evolutionId: string; patientId: string } | { ok: false; message: string }> {
  const { tenantId, userId, db } = ctx;
  try {
    return await db.$transaction(async (tx) => {
      // A troca de situação vem primeiro: dois cliques ao mesmo tempo, só um passa.
      const troca = await tx.applicationMap.updateMany({ where: { id: mapId, status: 'DRAFT' }, data: { status: 'DONE', concludedAt: new Date(), concludedById: userId } });
      const mapa = await tx.applicationMap.findFirst({ where: { id: mapId }, include: { points: { orderBy: { order: 'asc' }, select: POINT_SELECT } } });
      if (!mapa) throw new Recusa('Mapa não encontrado.');
      if (!troca.count) throw new Recusa('Este mapa já foi concluído.');
      if (!mapa.appointmentId) throw new Recusa('Escolha o atendimento deste mapa antes de concluir.');
      if (!mapa.points.length) throw new Recusa('Marque ao menos um ponto antes de concluir.');

      const pontos = mapa.points.map(mapPoint);
      for (const uso of usageByLot(pontos)) {
        const lote = uso.lotId ? await tx.productLot.findFirst({ where: { id: uso.lotId }, include: { product: { select: { openDays: true, unit: true } } } }) : null;
        if (!lote) throw new Recusa(`O lote de ${uso.productName} não existe mais. Escolha outro nos pontos.`);
        const info = lotInfo(lote);
        const impedido = lotBlocked(info, lote.product.openDays, today);
        if (impedido) throw new Recusa(`O lote ${lote.number} de ${uso.productName} ${impedido}. Troque o lote dos pontos.`);
        if (uso.quantity > lotBalance(info)) throw new Recusa(`O lote ${lote.number} de ${uso.productName} tem ${quantityText(lotBalance(info), lote.product.unit)} e o mapa usa ${quantityText(uso.quantity, lote.product.unit)}.`);
        const quantidade = new Prisma.Decimal(uso.quantity).div(100);
        // Confere o saldo de novo na própria gravação: outro atendimento pode ter baixado agora.
        const baixa = await tx.productLot.updateMany({
          where: { id: lote.id, discardedAt: null, used: { lte: lote.received.minus(quantidade) } },
          data: { used: { increment: quantidade }, ...(lote.openedOn ? {} : { openedOn: dayToDate(today) }) },
        });
        if (!baixa.count) throw new Recusa(`O saldo do lote ${lote.number} mudou agora há pouco. Confira e conclua de novo.`);
        await tx.lotUsage.create({ data: { tenantId, lotId: lote.id, patientId: mapa.patientId, mapId: mapa.id, quantity: quantidade, createdById: userId } });
      }

      const evolucao = await tx.evolution.create({
        data: { tenantId, patientId: mapa.patientId, professionalId: mapa.professionalId, description: evolutionFromMap(mapa.title, pontos, mapa.notes), createdById: userId },
        select: { id: true },
      });
      await tx.applicationMap.update({ where: { id: mapa.id }, data: { evolutionId: evolucao.id } });
      await tx.auditLog.create({ data: { tenantId, userId, action: 'APPLICATION_MAP_DONE', entity: 'ApplicationMap', entityId: mapa.id } });
      return { ok: true as const, evolutionId: evolucao.id, patientId: mapa.patientId };
    }, { timeout: 15_000 });
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, message: e.message };
    throw e;
  }
}
