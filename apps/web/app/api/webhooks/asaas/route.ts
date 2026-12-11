import { NextResponse } from 'next/server';
import { prisma } from '@clinicaiq/db';
import { chargeStatusFromEvent, isRefundOrChargeback, nextChargeStatus } from '@/lib/asaas-events';
import { getPayment, type AsaasPayment } from '@/lib/asaas';
import { secretMatches } from '@/lib/bearer';
import { applyPaidDifference } from '@/lib/plan-change';
import { applyPaidPeriod, periodChange } from '@/lib/period-charge';

/**
 * Asaas payment webhook.
 *
 * This is what turns a PIX that landed at 22h on a Sunday into a clinic that
 * can use its agenda on Monday morning without anyone at DreamClin touching
 * anything.
 */

/** Do aviso só se usa o id da cobrança: o resto vem da API do Asaas. */
interface AsaasEvent {
  event?: string;
  payment?: { id?: string };
}

/**
 * Asaas authenticates webhooks with a token the account owner sets, sent back
 * as `asaas-access-token`. Without it this endpoint is a public switch for
 * marking any invoice paid, so a missing secret refuses every call rather than
 * defaulting to open.
 */
function authorized(req: Request): boolean {
  return secretMatches(req.headers.get('asaas-access-token'), process.env.ASAAS_WEBHOOK_TOKEN);
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: AsaasEvent;
  try {
    body = (await req.json()) as AsaasEvent;
  } catch {
    return NextResponse.json({ error: 'invalid-json' }, { status: 400 });
  }

  const aviso = body.payment;
  if (!aviso?.id) {
    // Not a payment event (Asaas also sends subscription and transfer events).
    // Acknowledge so it is not retried forever.
    return NextResponse.json({ ok: true, ignored: body.event ?? 'sem evento' });
  }

  // O corpo do aviso só diz *qual* cobrança mudou. Situação e valor vêm da API
  // do Asaas: com o token do webhook vazado, um POST dizendo "pago" liberava o
  // plano de qualquer clínica. Fora do ar, 503 — o Asaas tenta de novo.
  let payment: AsaasPayment;
  try {
    payment = await getPayment(aviso.id);
  } catch (e) {
    console.error('[asaas webhook] não deu para conferir a cobrança', aviso.id, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'asaas-indisponivel' }, { status: 503 });
  }

  const charge = await prisma.charge.findUnique({
    where: { asaasChargeId: payment.id },
    select: { id: true, tenantId: true, subscriptionId: true, amountCents: true, kind: true, status: true },
  });

  const status = nextChargeStatus(charge?.status, chargeStatusFromEvent(undefined, payment));
  const paidAt = payment.paymentDate ? new Date(payment.paymentDate) : status === 'PAID' ? new Date() : null;
  const temValor = typeof payment.value === 'number';
  const valorCents = Math.round((payment.value ?? 0) * 100);
  const diferenca = charge?.kind === 'DIFFERENCE';

  if (isRefundOrChargeback(payment.status)) {
    // Só registra: o acesso segue a política de sempre.
    console.warn('[asaas webhook] estorno ou contestação', payment.id, payment.status);
  }

  let chargeId = charge?.id ?? null;
  let subscriptionId = charge?.subscriptionId ?? null;

  if (charge) {
    await prisma.charge.update({
      where: { id: charge.id },
      data: {
        status,
        paidAt,
        invoiceUrl: payment.invoiceUrl ?? undefined,
        bankSlipUrl: payment.bankSlipUrl ?? undefined,
        // A fatura do período vale o que o Asaas diz agora: trocar de plano
        // reajusta a fatura aberta lá (updatePendingPayments). A diferença
        // guarda o valor cobrado, para conferir o pago contra ele.
        ...(!diferenca && temValor ? { amountCents: valorCents } : {}),
      },
    });
  } else if (payment.subscription) {
    // The charge can arrive before we ever synced it — Asaas issues the next
    // invoice on its own schedule. Record it against the subscription we know.
    const sub = await prisma.subscription.findFirst({
      where: { asaasSubscriptionId: payment.subscription },
      select: { id: true, tenantId: true, termMonths: true },
    });
    if (sub) {
      const criada = await prisma.charge.create({
        data: {
          tenantId: sub.tenantId,
          subscriptionId: sub.id,
          asaasChargeId: payment.id,
          amountCents: valorCents,
          status,
          dueDate: payment.dueDate ? new Date(payment.dueDate) : new Date(),
          paidAt,
          invoiceUrl: payment.invoiceUrl ?? null,
          bankSlipUrl: payment.bankSlipUrl ?? null,
          change: periodChange(sub.termMonths),
        },
      });
      chargeId = criada.id;
      subscriptionId = sub.id;
    }
  }

  // Cobrança avulsa da diferença (subir de plano, mais gente no CRM): paga,
  // libera a mudança. Não mexe no período nem no status da assinatura: atrasar
  // a diferença não deixa a clínica inadimplente, só não libera o que foi pedido.
  if (charge && diferenca) {
    // Pago a menos do que a diferença vale não libera a mudança.
    if (status === 'PAID' && valorCents < charge.amountCents) {
      console.error('[asaas webhook] diferença paga abaixo do valor; mudança não liberada', payment.id, payment.value);
    } else if (status === 'PAID') {
      try {
        await applyPaidDifference(charge.id);
      } catch (e) {
        // 200 mesmo assim: um erro que se repete deixaria o Asaas tentando para
        // sempre (e travando a fila). A cobrança fica paga e não aplicada, e a
        // tela de Plano e a rotina diária tentam de novo.
        console.error('[asaas webhook] diferença paga, mudança não aplicada', charge.id, e instanceof Error ? e.message : e);
        return NextResponse.json({ ok: true, pendente: true });
      }
    }
    return NextResponse.json({ ok: true });
  }

  // Move the subscription itself. Paying is the only thing that should ever
  // restore access, and it must restore it immediately.
  const subscription = subscriptionId
    ? await prisma.subscription.findUnique({ where: { id: subscriptionId } })
    : null;

  // Cortesia não tem status a mover: não vence, não atrasa, e um aviso tardio
  // de uma cobrança antiga não pode marcar como inadimplente quem não deve nada.
  if (subscription && !subscription.complimentary) {
    if (status === 'PAID' && chargeId) {
      try {
        // Uma vez por fatura: CONFIRMED e depois RECEIVED não refazem o período.
        await applyPaidPeriod(chargeId, {
          valueCents: valorCents,
          dueDate: payment.dueDate ? new Date(payment.dueDate) : new Date(),
        });
      } catch (e) {
        // Erro de banco: o Asaas avisa de novo e o período é aplicado na próxima.
        console.error('[asaas webhook] pagamento do período não aplicado', chargeId, e instanceof Error ? e.message : e);
        return NextResponse.json({ error: 'periodo-nao-aplicado' }, { status: 500 });
      }
    } else if (status === 'OVERDUE') {
      await prisma.subscription.update({
        where: { id: subscription.id },
        data: { status: 'PAST_DUE' },
      });
    }
  }

  return NextResponse.json({ ok: true });
}
