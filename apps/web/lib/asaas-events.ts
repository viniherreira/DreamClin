/**
 * Tradução dos estados do Asaas para os nossos. Puro, fora de `asaas.ts` (que
 * é server-only), para poder ser testado.
 */

export type ChargeStatus = 'PENDING' | 'PAID' | 'OVERDUE' | 'REFUNDED' | 'CANCELLED';

/** Maps Asaas payment status onto our ChargeStatus. */
export function toChargeStatus(status: string): ChargeStatus {
  switch (status) {
    case 'RECEIVED':
    case 'CONFIRMED':
    case 'RECEIVED_IN_CASH':
      return 'PAID';
    case 'OVERDUE':
      return 'OVERDUE';
    case 'REFUNDED':
    case 'REFUND_REQUESTED':
    case 'REFUND_IN_PROGRESS':
      return 'REFUNDED';
    // Contestação no cartão: o dinheiro está retido. Não volta a "pendente"
    // (não é uma fatura a pagar de novo) nem mexe no acesso; só fica registrado.
    case 'CHARGEBACK_REQUESTED':
    case 'CHARGEBACK_DISPUTE':
    case 'AWAITING_CHARGEBACK_REVERSAL':
      return 'REFUNDED';
    case 'DELETED':
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'PENDING';
  }
}

/**
 * Status da cobrança a partir de um evento de webhook.
 *
 * O evento manda mais que o `status` do pagamento. Quando uma cobrança é
 * removida, o Asaas avisa com `PAYMENT_DELETED` e manda o pagamento com o
 * último status que ele tinha — "PENDING" ou "OVERDUE". Ler só o status
 * reabria o boleto que acabamos de cancelar e marcava a clínica como
 * inadimplente três segundos depois de ela deixar de dever qualquer coisa: foi
 * o que aconteceu na primeira cortesia concedida.
 */
export function chargeStatusFromEvent(
  event: string | undefined,
  payment: { status?: string; deleted?: boolean },
): ChargeStatus {
  if (event === 'PAYMENT_DELETED' || payment.deleted) return 'CANCELLED';
  return toChargeStatus(payment.status ?? '');
}

/** Estorno ou contestação de uma cobrança: só se registra, o acesso não muda. */
export function isRefundOrChargeback(status: string | undefined): boolean {
  return Boolean(status && (status.startsWith('CHARGEBACK') || status.startsWith('REFUND') || status === 'AWAITING_CHARGEBACK_REVERSAL'));
}

/**
 * O status que fica gravado: uma cobrança paga não volta a "pendente" por um
 * aviso fora de ordem.
 */
export function nextChargeStatus(current: string | null | undefined, incoming: ChargeStatus): ChargeStatus {
  return current === 'PAID' && incoming === 'PENDING' ? 'PAID' : incoming;
}
