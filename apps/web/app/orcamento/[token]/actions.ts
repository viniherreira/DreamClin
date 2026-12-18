'use server';

import { prisma } from '@clinicaiq/db';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { notifyCrm } from '@/crm/notify';
import { timelineQuote } from '@/lib/timeline-hooks';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { describePayment } from '@/lib/payment-terms';
import { quoteStillValid, quoteValidSince } from '@/lib/quote-validity';
import { clinicToday } from '@/lib/tz';
import { itemPackageText } from '@/lib/packages';
import { bridgePublicQuoteAccepted } from '@/fin/bridge';
import { createPackagesTx } from '@/lib/packages-server';

export type PublicResult = { ok: boolean; message?: string };

/**
 * Loads a quote by its public token for the patient-facing page. No auth — the
 * token is the capability.
 *
 * Só lê. Marcar "Visualizado" aqui, no carregamento, fazia a pré-visualização
 * de link do WhatsApp (que abre a página assim que a clínica envia) contar como
 * o paciente vendo. Quem marca é `markPublicQuoteViewed`, chamada pelo
 * navegador do paciente. Vencido aparece como expirado sem gravar nada; o
 * `respond` grava quando alguém tenta responder.
 */
export async function getPublicQuote(token: string) {
  const quote = await prisma.quote.findUnique({
    where: { publicToken: token },
    include: {
      items: { orderBy: { id: 'asc' } },
      patient: { select: { name: true } },
      tenant: { select: { name: true, phone: true, email: true } },
      professional: { select: { name: true, registration: true } },
    },
  });
  if (!quote) return null;

  const status =
    (quote.status === 'SENT' || quote.status === 'VIEWED') && !quoteStillValid(quote.validUntil, clinicToday()) ? 'EXPIRED' : quote.status;

  return {
    number: quote.number,
    status,
    /** Qual envio o paciente está vendo: a resposta só vale para ele. */
    sentAt: quote.sentAt?.toISOString() ?? null,
    clinicName: quote.tenant.name,
    clinicPhone: quote.tenant.phone,
    patientName: quote.patient.name,
    validUntil: quote.validUntil.toISOString(),
    notes: quote.notes,
    rejectReason: quote.rejectReason,
    subtotal: Number(quote.subtotal),
    total: Number(quote.total),
    discountType: quote.discountType,
    discountValue: Number(quote.discountValue),
    payment: describePayment({
      total: Number(quote.total),
      downPayment: Number(quote.downPayment),
      installments: quote.installments,
      method: quote.paymentMethod,
    }),
    professional: quote.professional
      ? [quote.professional.name, quote.professional.registration].filter(Boolean).join(' · ')
      : null,
    items: quote.items.map((it) => ({
      id: it.id,
      name: it.name,
      description: it.description,
      quantity: it.quantity,
      unitPrice: Number(it.unitPrice),
      discountPercent: Number(it.discountPercent ?? 0),
      total: Number(it.total),
      package: itemPackageText(it),
    })),
  };
}

/**
 * O paciente abriu o orçamento (chamada pelo navegador dele, depois que a página
 * carregou: robô de pré-visualização não roda isso). Só o primeiro SENT → VIEWED.
 */
export async function markPublicQuoteViewed(token: string): Promise<void> {
  if (typeof token !== 'string' || !token) return;
  await prisma.quote.updateMany({
    where: { publicToken: token, status: 'SENT', validUntil: { gte: quoteValidSince(clinicToday()) } },
    data: { status: 'VIEWED', viewedAt: new Date() },
  });
}

async function respond(
  token: string,
  decision: 'ACCEPTED' | 'REJECTED',
  sentAt: string | null,
  reason?: string,
): Promise<PublicResult> {
  const h = await headers();
  const ip = clientIp(h);
  const rl = await rateLimit(`quote-respond:${ip}`, 15, 60_000);
  if (!rl.ok) return { ok: false, message: 'Muitas tentativas. Tente novamente em instantes.' };

  const quote = await prisma.quote.findUnique({
    where: { publicToken: token },
    select: { id: true, status: true, sentAt: true, validUntil: true, tenantId: true, patientId: true },
  });
  if (!quote) return { ok: false, message: 'Orçamento não encontrado.' };
  // A clínica voltou para rascunho, ou mudou e enviou de novo, com esta página
  // aberta: o paciente não pode aceitar um valor que ele não viu.
  if (quote.status === 'DRAFT' || (quote.sentAt?.toISOString() ?? null) !== sentAt) {
    return { ok: false, message: 'A clínica atualizou este orçamento. Recarregue a página para ver a versão nova.' };
  }
  if (quote.status !== 'SENT' && quote.status !== 'VIEWED') {
    return { ok: false, message: 'Este orçamento já foi respondido.' };
  }
  // Vale até o fim do dia do "Válido até", no fuso da clínica.
  const hoje = clinicToday();
  if (!quoteStillValid(quote.validUntil, hoje)) {
    await prisma.quote.updateMany({ where: { id: quote.id, status: { in: ['SENT', 'VIEWED'] } }, data: { status: 'EXPIRED' } });
    return { ok: false, message: 'Este orçamento expirou.' };
  }

  // Grava só se ninguém respondeu no meio tempo (dois cliques, duas abas, a clínica aprovando junto).
  const mudou = await prisma.$transaction(async (tx) => {
    const r = await tx.quote.updateMany({
      where: { id: quote.id, status: { in: ['SENT', 'VIEWED'] }, sentAt: quote.sentAt, validUntil: { gte: quoteValidSince(hoje) } },
      data:
        decision === 'ACCEPTED'
          ? { status: 'ACCEPTED', acceptedAt: new Date() }
          : { status: 'REJECTED', rejectedAt: new Date(), rejectReason: reason?.slice(0, 500) || null },
    });
    // Item vendido como pacote: as sessões do paciente nascem junto com a aprovação.
    if (r.count && decision === 'ACCEPTED') await createPackagesTx(tx, quote.tenantId, quote.id);
    return r;
  });
  if (mudou.count === 0) return { ok: false, message: 'Este orçamento já foi respondido.' };

  // Financeiro completo: o plano de pagamento vira títulos, como na aprovação pela clínica.
  // Se falhar aqui, o orçamento aprovado sem título é pego pela migração na próxima tela do financeiro.
  if (decision === 'ACCEPTED') {
    try {
      await bridgePublicQuoteAccepted(quote.tenantId, quote.id);
    } catch (err) {
      console.error('[orcamento-publico] títulos do orçamento aprovado', err);
    }
  }

  await prisma.auditLog.create({
    data: {
      tenantId: quote.tenantId,
      action: decision === 'ACCEPTED' ? 'QUOTE_ACCEPTED' : 'QUOTE_REJECTED',
      entity: 'Quote',
      entityId: quote.id,
      ipAddress: ip,
    },
  });

  if (decision === 'ACCEPTED') after(() => timelineQuote(quote.tenantId, quote.id, 'quote.accepted', null, 'Paciente pelo link'));
  after(() =>
    notifyCrm(
      quote.tenantId,
      decision === 'ACCEPTED'
        ? { type: 'quote.accepted', patientId: quote.patientId, quoteId: quote.id }
        : { type: 'quote.rejected', patientId: quote.patientId, quoteId: quote.id, reason },
    ),
  );

  return { ok: true };
}

export async function acceptPublicQuote(token: string, sentAt: string | null): Promise<PublicResult> {
  return respond(token, 'ACCEPTED', sentAt);
}

export async function rejectPublicQuote(token: string, sentAt: string | null, reason: string): Promise<PublicResult> {
  return respond(token, 'REJECTED', sentAt, reason);
}
