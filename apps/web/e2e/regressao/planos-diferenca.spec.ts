import { test, expect } from '@playwright/test';
import { prisma } from '@clinicaiq/db';
import { E2E_TENANT_SLUG } from '../support/seed';
import { productPriceCents } from '../../lib/products';
import { differenceCents, runningPeriod } from '../../lib/proration';
import { planForTerm } from '../../lib/terms';

/**
 * No meio de um período já pago, subir de plano custa só a diferença,
 * proporcional ao tempo que falta, e a mudança espera o pagamento. A tela de
 * Plano diz o valor antes de confirmar e mostra a mudança aguardando, com a
 * saída de desistir. Põe a clínica de teste como pagante de um ano e devolve.
 */
const SHOTS = process.env.E2E_SHOTS;
const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** O texto da tela usa espaço comum ou o espaço duro do formato de moeda. */
const valor = (cents: number) => new RegExp(brl(cents).replace(/[.$]/g, '\\$&').replace(/\s/g, '\\s'));

test('Plano: diferença ao subir de plano no meio do período', async ({ page }) => {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: E2E_TENANT_SLUG }, select: { id: true } });
  const antes = await prisma.subscription.findUniqueOrThrow({
    where: { tenantId: tenant.id },
    select: {
      id: true,
      complimentary: true,
      status: true,
      tier: true,
      termMonths: true,
      trialEndsAt: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      clinicEnabled: true,
      crmEnabled: true,
      asaasSubscriptionId: true,
      asaasCustomerId: true,
      paidMonthlyCents: true,
      billedValueCents: true,
    },
  });
  const { id: subId, ...estado } = antes;
  const essencial = await prisma.plan.findUniqueOrThrow({ where: { tier: 'ESSENCIAL' } });
  const profissional = await prisma.plan.findUniqueOrThrow({ where: { tier: 'PROFISSIONAL' } });
  const pessoas = await prisma.user.findMany({ where: { tenantId: tenant.id }, select: { id: true, crmSeat: true } });

  // Um ano pago há 73 dias: faltam 292 dos 365.
  const hoje = new Date();
  const inicio = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() - 73));
  const fim = new Date(Date.UTC(inicio.getUTCFullYear() + 1, inicio.getUTCMonth(), inicio.getUTCDate()));
  const pago = productPriceCents(planForTerm(essencial, 12), 'AGENDA');
  let cobranca: string | null = null;

  try {
    await prisma.user.updateMany({ where: { tenantId: tenant.id }, data: { crmSeat: false } });
    await prisma.subscription.update({
      where: { id: subId },
      data: {
        complimentary: false,
        status: 'ACTIVE',
        tier: 'ESSENCIAL',
        termMonths: 12,
        trialEndsAt: null,
        currentPeriodStart: inicio,
        currentPeriodEnd: fim,
        clinicEnabled: true,
        crmEnabled: false,
        asaasSubscriptionId: 'sub_e2e_diferenca',
        asaasCustomerId: 'cus_e2e_diferenca',
        paidMonthlyCents: pago,
        billedValueCents: pago * 12,
      },
    });

    await page.goto('/configuracoes#plano');
    const prazos = page.getByRole('radiogroup', { name: 'Prazo do plano' });
    await expect(prazos.getByRole('radio', { name: /12 meses/ })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('radio', { name: 'Agenda', exact: true }).click();

    // Subir para o Profissional: a tela diz quanto é a diferença antes de confirmar.
    // Sem o Asaas configurado (como neste computador de desenvolvimento) a tela
    // não deixa trocar de plano; aí esta parte fica de fora e segue o resto.
    const cartao = page.getByRole('article').filter({ has: page.getByRole('heading', { name: `Agenda ${profissional.name}`, exact: true }) });
    const trocar = cartao.getByRole('button', { name: /Trocar para este/ });
    await expect(trocar).toBeVisible();
    if (await trocar.isEnabled()) {
      await trocar.click();
      const confirmar = page.getByRole('region', { name: new RegExp(`Agenda ${profissional.name}`) });
      await expect(confirmar).toContainText('Você paga agora só a diferença de');
      await expect(confirmar).toContainText('proporcional aos');
      await expect(confirmar).toContainText('O plano novo vale assim que o pagamento for confirmado');
      // O valor é o da regra: a diferença por mês, pelos 12 meses, na proporção do que falta.
      const periodo = runningPeriod({ status: 'ACTIVE', currentPeriodStart: inicio, currentPeriodEnd: fim, paidMonthlyCents: pago })!;
      const teto = differenceCents(periodo, productPriceCents(planForTerm(profissional, 12), 'AGENDA'), inicio);
      const texto = (await confirmar.textContent()) ?? '';
      const lido = Number((/diferença de R\$\s?([\d.]+,\d{2})/.exec(texto)?.[1] ?? '0').replace(/\./g, '').replace(',', '.')) * 100;
      expect(lido).toBeGreaterThan(teto * 0.79);
      expect(lido).toBeLessThan(teto * 0.81);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/plano-diferenca-confirmar.png`, fullPage: true });
      await confirmar.getByRole('button', { name: 'Voltar' }).click();

      // Descer de plano não tem diferença: a troca vale na hora.
      await prisma.subscription.update({ where: { id: subId }, data: { tier: 'PROFISSIONAL', paidMonthlyCents: productPriceCents(planForTerm(profissional, 12), 'AGENDA') } });
      await page.reload();
      await page.getByRole('radio', { name: 'Agenda', exact: true }).click();
      await page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: `Agenda ${essencial.name}`, exact: true }) })
        .getByRole('button', { name: /Trocar para este/ })
        .click();
      await expect(page.getByRole('region', { name: new RegExp(`Agenda ${essencial.name}`) })).toContainText('A troca vale na hora, sem nada a pagar agora');
    }
    await prisma.subscription.update({ where: { id: subId }, data: { tier: 'ESSENCIAL', paidMonthlyCents: pago } });

    // Com a cobrança da diferença aberta, a tela mostra a mudança aguardando.
    const c = await prisma.charge.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: subId,
        kind: 'DIFFERENCE',
        amountCents: 97_920,
        status: 'PENDING',
        dueDate: new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() + 3)),
        invoiceUrl: 'https://sandbox.asaas.com/i/e2e-diferenca',
        change: { type: 'plan', tier: 'PROFISSIONAL', product: 'AGENDA', months: 12, userId: pessoas[0]!.id, monthlyCents: 20_300, label: `Agenda ${profissional.name}` },
      },
    });
    cobranca = c.id;
    await page.reload();
    const aguardando = page.getByRole('region', { name: 'Mudança aguardando pagamento' });
    await expect(aguardando).toContainText(`Agenda ${profissional.name}`);
    await expect(aguardando).toContainText(valor(97_920));
    await expect(aguardando.getByRole('link', { name: /Pagar a diferença/ })).toHaveAttribute('href', 'https://sandbox.asaas.com/i/e2e-diferenca');
    // Enquanto não paga, o plano é o de antes.
    await expect(page.getByRole('table').getByText('diferença')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/plano-diferenca-aguardando.png`, fullPage: true });

    // Desistir remove a cobrança e nada muda.
    await aguardando.getByRole('button', { name: 'Desistir da mudança' }).click();
    await expect(aguardando).toHaveCount(0);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('CANCELLED');
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: subId } })).tier).toBe('ESSENCIAL');
  } finally {
    if (cobranca) await prisma.charge.deleteMany({ where: { id: cobranca } });
    await prisma.subscription.update({ where: { id: subId }, data: estado });
    for (const p of pessoas) await prisma.user.update({ where: { id: p.id }, data: { crmSeat: p.crmSeat } });
  }
});
