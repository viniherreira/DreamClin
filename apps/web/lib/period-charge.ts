import { prisma, type Prisma } from '@clinicaiq/db';
import { addMonths, parseTerm, termOf, type TermMonths } from './terms';

/**
 * A cobrança do período (3, 6 ou 12 meses) que renova a assinatura.
 *
 * O prazo de cada cobrança fica guardado nela (`Charge.change.termMonths`):
 * pago, o período vale os meses que aquela fatura cobrou, e não o prazo que a
 * assinatura tiver no dia do aviso. Enquanto a fatura está aberta, o prazo
 * acompanha o da assinatura, porque o Asaas reajusta o valor dela junto
 * (`updatePendingPayments`).
 */

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** O prazo guardado na cobrança do período, se houver. */
export function readPeriodTerm(change: unknown): TermMonths | null {
  return parseTerm(asObject(change).termMonths);
}

/** O JSON a gravar na cobrança do período com o prazo. */
export function periodChange(months: number | null | undefined): Prisma.InputJsonValue {
  return { termMonths: termOf(months).months };
}

/** As faturas do período ainda abertas passam a valer o prazo atual da assinatura. */
export async function setOpenPeriodTerm(subscriptionId: string, months: number | null | undefined): Promise<void> {
  await prisma.charge.updateMany({
    where: { subscriptionId, kind: 'PERIOD', appliedAt: null, status: { in: ['PENDING', 'OVERDUE'] } },
    data: { change: periodChange(months) },
  });
}

/**
 * Remove no Asaas as faturas do período ainda abertas (ao cancelar o plano). A
 * que o Asaas recusar fica como está; "não existe mais" (404) conta como
 * removida. Devolve quantas saíram.
 */
export async function dropOpenPeriodCharges(
  subscriptionId: string,
  deletePayment?: (asaasChargeId: string) => Promise<void>,
): Promise<number> {
  const abertas = await prisma.charge.findMany({
    where: { subscriptionId, kind: 'PERIOD', status: { in: ['PENDING', 'OVERDUE'] } },
    select: { id: true, asaasChargeId: true },
  });
  if (!abertas.length) return 0;
  const apagar = deletePayment ?? (await import('./asaas')).deletePayment;
  const saiu: string[] = [];
  for (const c of abertas) {
    if (!c.asaasChargeId) {
      saiu.push(c.id);
      continue;
    }
    try {
      await apagar(c.asaasChargeId);
      saiu.push(c.id);
    } catch (e) {
      if ((e as { status?: number })?.status === 404) saiu.push(c.id);
      else console.error('[cobranca] Asaas recusou remover a fatura', c.asaasChargeId, e instanceof Error ? e.message : e);
    }
  }
  if (saiu.length) await prisma.charge.updateMany({ where: { id: { in: saiu } }, data: { status: 'CANCELLED' } });
  return saiu.length;
}

/**
 * A clínica já teve cobrança e deixou vencer? Fatura do período vencida ou
 * removida sem pagamento, ou assinatura atrasada, suspensa ou cancelada depois
 * de já ter tido cobrança. Quem acabou o teste sem nunca ter assinado não conta.
 * Quem chama confere antes que o período já acabou e que não há teste aberto.
 */
export async function lapsedBefore(sub: {
  id: string;
  status: string;
  cancelledAt: Date | null;
}): Promise<boolean> {
  const naoPaga = await prisma.charge.count({
    where: { subscriptionId: sub.id, kind: 'PERIOD', paidAt: null, status: { in: ['OVERDUE', 'CANCELLED'] } },
  });
  if (naoPaga > 0) return true;
  if (!['PAST_DUE', 'SUSPENDED', 'CANCELLED'].includes(sub.status) && !sub.cancelledAt) return false;
  if (sub.cancelledAt) return true;
  return (await prisma.charge.count({ where: { subscriptionId: sub.id, kind: 'PERIOD' } })) > 0;
}

export type PeriodResult =
  /** O período andou (ou, no mesmo período, o valor pago foi acertado). */
  | 'applied'
  /** Esta cobrança já tinha sido aplicada: aviso repetido. */
  | 'already'
  /** Cobrança de um período mais antigo que o atual: o período não volta. */
  | 'older'
  /** Cortesia ou assinatura sumida: nada a mover. */
  | 'skipped';

/**
 * Aplica uma cobrança do período paga. Uma vez só: o Asaas avisa CONFIRMED e
 * depois RECEIVED da mesma fatura, e a segunda não pode refazer o período.
 *
 * O período conta do vencimento, não de hoje. Nunca volta para trás: o aviso
 * atrasado de uma fatura antiga não encurta o que já está pago. No mesmo
 * período, o valor por mês pago só sobe (uma diferença já paga continua valendo).
 */
export async function applyPaidPeriod(
  chargeId: string,
  paid: { valueCents: number; dueDate: Date },
  now: Date = new Date(),
): Promise<PeriodResult> {
  const charge = await prisma.charge.findUnique({
    where: { id: chargeId },
    select: { kind: true, subscriptionId: true, change: true },
  });
  if (!charge || charge.kind !== 'PERIOD') return 'skipped';
  const sub = await prisma.subscription.findUnique({
    where: { id: charge.subscriptionId },
    select: { id: true, termMonths: true, currentPeriodEnd: true, paidMonthlyCents: true, complimentary: true },
  });
  if (!sub || sub.complimentary) return 'skipped';

  const tomou = await prisma.charge.updateMany({ where: { id: chargeId, kind: 'PERIOD', appliedAt: null }, data: { appliedAt: now } });
  if (tomou.count === 0) return 'already';

  try {
    const meses = readPeriodTerm(charge.change) ?? termOf(sub.termMonths).months;
    const fim = addMonths(paid.dueDate, meses);
    const porMes = Math.round(paid.valueCents / meses);
    // O prazo fica gravado como foi pago.
    await prisma.charge.update({
      where: { id: chargeId },
      data: { change: { ...asObject(charge.change), termMonths: meses } as Prisma.InputJsonValue },
    });

    if (fim.getTime() < sub.currentPeriodEnd.getTime()) {
      console.warn('[cobranca] fatura de um período anterior paga; período mantido', chargeId);
      return 'older';
    }
    const mesmoPeriodo = fim.getTime() === sub.currentPeriodEnd.getTime();

    await prisma.subscription.update({
      where: { id: sub.id },
      data: {
        status: 'ACTIVE',
        currentPeriodStart: paid.dueDate,
        currentPeriodEnd: fim,
        graceEndsAt: null,
        trialEndsAt: null,
        // O valor por mês que este período deixou pago: é contra ele que se
        // mede a diferença de uma mudança no meio do período.
        paidMonthlyCents: mesmoPeriodo ? Math.max(sub.paidMonthlyCents ?? 0, porMes) : porMes,
      },
    });
    return 'applied';
  } catch (e) {
    // Devolve a vez: o próximo aviso tenta de novo.
    await prisma.charge.update({ where: { id: chargeId }, data: { appliedAt: null } });
    throw e;
  }
}
