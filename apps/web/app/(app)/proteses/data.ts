import 'server-only';

import type { TenantPrismaClient } from '@clinicaiq/db';
import { addDays, dayToDate, type Day } from '@/lib/financeiro/dates';
import { VALID_TEETH } from '@/lib/odontogram';
import { displayName } from '@/lib/patient-name';
import { isWorkType, suggestWork } from '@/lib/prosthetics';
import { INSTALLED_DAYS, loadOrders, type OrderView } from '@/lib/prosthetics-server';
import { parseTeeth } from '@/lib/teeth';

export interface Option {
  id: string;
  name: string;
}

/** O que está em andamento e o que foi instalado há pouco. `keep` traz também o pedido aberto pelo link. */
export async function boardOrders(db: TenantPrismaClient, today: Day, showCost: boolean, keep?: string): Promise<OrderView[]> {
  const limite = addDays(today, -INSTALLED_DAYS);
  const rows = await loadOrders(db, {
    where: { OR: [{ cancelledAt: null, NOT: { stage: 'INSTALLED', updatedAt: { lt: dayToDate(limite) } } }, ...(keep ? [{ id: keep }] : [])] },
    showCost,
    today,
  });
  return rows.filter((o) => o.id === keep || o.stage !== 'INSTALLED' || o.since >= limite);
}

export async function orderOptions(db: TenantPrismaClient): Promise<{ professionals: Option[]; labs: Option[] }> {
  const [professionals, labs] = await Promise.all([
    db.professional.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.finContact.findMany({ where: { kind: 'LAB', active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  return { professionals, labs };
}

export interface OrderPrefill {
  patient: Option | null;
  professionalId: string | null;
  quoteItemId: string | null;
  quoteLabel: string | null;
  teeth: number[];
  workType: string;
  workLabel: string;
}

/** Pedido novo aberto pela ficha, pelo orçamento aprovado ou pelo odontograma, já com o que se sabe. */
export async function orderPrefill(db: TenantPrismaClient, p: { paciente?: string; item?: string; dentes?: string; trabalho?: string }): Promise<OrderPrefill> {
  const orcamento = p.item
    ? await db.quote.findFirst({
        where: { status: 'ACCEPTED', items: { some: { id: p.item } } },
        select: { number: true, patientId: true, professionalId: true, items: { where: { id: p.item }, select: { name: true, description: true } } },
      })
    : null;
  const pacienteId = orcamento?.patientId ?? p.paciente;
  const paciente = pacienteId ? await db.patient.findFirst({ where: { id: pacienteId, deletedAt: null }, select: { id: true, name: true, socialName: true } }) : null;
  const item = orcamento?.items[0];
  const doItem = parseTeeth(item?.description ?? '');
  const dentes = doItem.length ? doItem : (p.dentes ?? '').split(',').map(Number);
  const workType = p.trabalho && isWorkType(p.trabalho) ? p.trabalho : ((item && suggestWork(item.name)) ?? 'COROA');
  return {
    patient: paciente && { id: paciente.id, name: displayName(paciente) },
    professionalId: orcamento?.professionalId ?? null,
    quoteItemId: item ? p.item! : null,
    quoteLabel: item ? `${item.name}, do orçamento nº ${orcamento!.number}` : null,
    teeth: dentes.filter((n) => VALID_TEETH.has(n)),
    workType,
    workLabel: workType === 'OUTRO' && item ? item.name.slice(0, 60) : '',
  };
}
