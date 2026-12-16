import 'server-only';

import type { TenantPrismaClient } from '@clinicaiq/db';
import { lotInfo } from '@/lib/aesthetic-server';
import { isProductKind, lotBalance, lotLastDay, lotState, productAlerts, toCentesimos, type LotState, type ProductAlert, type ProductKind } from '@/lib/aesthetic';
import { dateToDay, type Day } from '@/lib/financeiro/dates';

export interface LotRow {
  id: string;
  number: string;
  expiresOn: Day;
  receivedOn: Day;
  openedOn: Day | null;
  /** O último dia em que pode ser usado (embalagem ou prazo depois de aberto). */
  lastDay: Day;
  received: number;
  used: number;
  balance: number;
  state: LotState;
  discardReason: string | null;
  /** Entrou nas contas a pagar. */
  payable: boolean;
}

export interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  kind: ProductKind;
  unit: string;
  yieldPerPackage: number | null;
  openDays: number | null;
  lowBalance: number | null;
  active: boolean;
  lots: LotRow[];
  alerts: ProductAlert[];
  /** Saldo dos lotes que podem ser aplicados. */
  available: number;
}

/** Os produtos com os lotes e os avisos. Quantidades em centésimos. */
export async function loadProducts(db: TenantPrismaClient, today: Day): Promise<ProductRow[]> {
  const rows = await db.aestheticProduct.findMany({
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    include: { lots: { orderBy: [{ expiresOn: 'asc' }, { createdAt: 'asc' }] } },
  });
  return rows.map((p) => {
    const lots = p.lots.map((l): LotRow => {
      const info = lotInfo(l);
      return {
        id: l.id,
        number: l.number,
        expiresOn: info.expiresOn,
        receivedOn: dateToDay(l.receivedOn),
        openedOn: info.openedOn,
        lastDay: lotLastDay(info, p.openDays),
        received: info.received,
        used: info.used,
        balance: lotBalance(info),
        state: lotState(info, p.openDays, today),
        discardReason: l.discardReason,
        payable: Boolean(l.titleId),
      };
    });
    const regras = { openDays: p.openDays, lowBalance: p.lowBalance === null ? null : toCentesimos(p.lowBalance), unit: p.unit };
    return {
      id: p.id,
      name: p.name,
      brand: p.brand,
      kind: isProductKind(p.kind) ? p.kind : 'OUTRO',
      unit: p.unit,
      yieldPerPackage: p.yieldPerPackage === null ? null : toCentesimos(p.yieldPerPackage),
      openDays: p.openDays,
      lowBalance: regras.lowBalance,
      active: p.active,
      lots,
      alerts: p.active ? productAlerts({ ...regras, lots: lots.map((l) => ({ ...l, discarded: l.state === 'DISCARDED' })) }, today) : [],
      available: lots.filter((l) => l.state === 'OK' || l.state === 'EXPIRING').reduce((s, l) => s + l.balance, 0),
    };
  });
}
