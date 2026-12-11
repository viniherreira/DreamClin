import { test, expect } from '@playwright/test';
import { prisma } from '@clinicaiq/db';
import { E2E_TENANT_SLUG } from '../support/seed';
import { productPriceCents } from '../../lib/products';
import { periodTotalCents, planForTerm } from '../../lib/terms';

/**
 * Não existe plano mensal: a tela de Plano vende 3, 6 ou 12 meses, mostra o
 * valor por mês de cada prazo (com o desconto) e o total do período, e guarda o
 * prazo escolhido. Tira a clínica de teste da cortesia, põe em teste grátis e
 * devolve como estava.
 */
const SHOTS = process.env.E2E_SHOTS;

/** "R$ 2.028", com qualquer espaço entre o cifrão e o número. */
const reais = (cents: number) =>
  new RegExp(`R\\$\\s?${(cents / 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }).replace(/\./g, '\\.')}(?![\\d.])`);

test('Plano: prazos de 3, 6 e 12 meses, sem mensal', async ({ page }) => {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: E2E_TENANT_SLUG }, select: { id: true } });
  const antes = await prisma.subscription.findUniqueOrThrow({
    where: { tenantId: tenant.id },
    select: {
      complimentary: true,
      status: true,
      tier: true,
      termMonths: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      clinicEnabled: true,
      crmEnabled: true,
    },
  });
  const profissional = await prisma.plan.findUniqueOrThrow({ where: { tier: 'PROFISSIONAL' } });
  const clinica = await prisma.plan.findUniqueOrThrow({ where: { tier: 'CLINICA' } });
  const fimDoTeste = new Date(Date.now() + 10 * 86_400_000);

  try {
    await prisma.subscription.update({
      where: { tenantId: tenant.id },
      data: {
        complimentary: false,
        status: 'TRIALING',
        tier: 'PROFISSIONAL',
        termMonths: 3,
        trialEndsAt: fimDoTeste,
        currentPeriodEnd: fimDoTeste,
        clinicEnabled: true,
        crmEnabled: true,
      },
    });

    await page.goto('/configuracoes#plano');
    const prazos = page.getByRole('radiogroup', { name: 'Prazo do plano' });
    await expect(prazos.getByRole('radio')).toHaveCount(3);
    await expect(prazos.getByRole('radio', { name: /3 meses/ })).toHaveAttribute('aria-checked', 'true');
    await expect(prazos.getByRole('radio', { name: /6 meses/ })).toContainText('5% de desconto');
    await expect(prazos.getByRole('radio', { name: /12 meses/ })).toContainText('15% de desconto');
    // Nada de mensal em lugar nenhum da tela.
    await expect(page.getByText(/mensal|1 mês/i)).toHaveCount(0);

    const cartao = page.getByRole('article').filter({ has: page.getByRole('heading', { name: `Completo ${clinica.name}`, exact: true }) });
    const preco = (meses: number) => productPriceCents(planForTerm(clinica, meses), 'COMPLETO');

    // 3 meses: o preço cheio por mês e o trimestre inteiro.
    await expect(cartao).toContainText(reais(preco(3)));
    await expect(cartao).toContainText(reais(periodTotalCents(preco(3), 3)));
    await expect(cartao).toContainText('a cada 3 meses');

    // 12 meses: 15% a menos por mês, cobrado o ano inteiro.
    await prazos.getByRole('radio', { name: /12 meses/ }).click();
    expect(preco(12)).toBeLessThan(preco(3));
    await expect(cartao).toContainText(reais(preco(12)));
    await expect(cartao).toContainText(reais(periodTotalCents(preco(12), 12)));
    await expect(cartao).toContainText('a cada 12 meses');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/plano-prazos.png`, fullPage: true });

    // Escolher o plano: a confirmação diz o prazo e o total, e que nada é cobrado no teste.
    await cartao.getByRole('button', { name: /Escolher este/ }).click();
    const confirmar = page.getByRole('region', { name: new RegExp(`Completo ${clinica.name}`) });
    await expect(confirmar).toContainText('12 meses');
    await expect(confirmar).toContainText(reais(periodTotalCents(preco(12), 12)));
    await expect(confirmar).toContainText('Você não paga nada hoje');
    await expect(confirmar).toContainText('renova a cada 12 meses');

    // Seguir testando com ele guarda o plano e o prazo.
    await confirmar.getByRole('button', { name: 'Continuar testando com este plano' }).click();
    await expect
      .poll(async () => {
        const s = await prisma.subscription.findUniqueOrThrow({ where: { tenantId: tenant.id }, select: { tier: true, termMonths: true } });
        return `${s.tier} ${s.termMonths}`;
      })
      .toBe('CLINICA 12');
    await expect(page.getByText(/no plano de 12 meses/)).toBeVisible();
    // O plano do teste mostra o valor por mês do prazo guardado.
    expect(preco(12)).not.toBe(productPriceCents(planForTerm(profissional, 12), 'COMPLETO'));
  } finally {
    await prisma.subscription.update({ where: { tenantId: tenant.id }, data: antes });
  }
});
