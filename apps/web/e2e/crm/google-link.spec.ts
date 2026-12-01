import { test, expect } from '@playwright/test';
import { encrypt, prisma } from '@clinicaiq/db';
import { E2E_TENANT_SLUG } from '../support/seed';

/**
 * O link de WhatsApp dos anúncios do Google: o cartão em Canais e a página
 * pública que abre o WhatsApp da clínica com a mensagem pronta (e o código do
 * clique). A página usa uma clínica descartável com WhatsApp conectado.
 */

const SHOTS = process.env.E2E_SHOTS;

test('Canais mostra o link do WhatsApp para os anúncios do Google', async ({ page }) => {
  await page.goto('/crm/whatsapp');
  const cartao = page.getByRole('region', { name: 'Link do WhatsApp para os anúncios do Google' });
  await expect(cartao).toBeVisible();
  await expect(cartao.getByText(new RegExp(`/whatsapp/${E2E_TENANT_SLUG}$`))).toBeVisible();
  await expect(cartao.getByText('campanha={campaignid}&anuncio={creative}')).toBeVisible();
  await cartao.scrollIntoViewIfNeeded();
  if (SHOTS) await cartao.screenshot({ path: `${SHOTS}/google-link-canais.png` });
});

test('a página do link abre o WhatsApp da clínica com o código do clique', async ({ page }) => {
  const key = process.env.ENCRYPTION_MASTER_KEY!;
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `glk_${suffix}`, name: 'Sorriso Prado', slug: `glk-${suffix}` } });
  await prisma.subscription.create({
    data: { tenantId: tenant.id, tier: 'PROFISSIONAL', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true },
  });
  await prisma.whatsAppCloudAccount.create({
    data: {
      tenantId: tenant.id,
      wabaId: 'WABA',
      phoneNumberId: `8${Date.now()}`.slice(0, 15),
      displayPhone: '+55 11 98765-4321',
      accessTokenEncrypted: encrypt('x', key, tenant.id),
    },
  });

  try {
    // Sem nada do Google no link: abre o WhatsApp, sem guardar clique.
    await page.goto(`/whatsapp/${tenant.slug}`);
    await expect(page.getByRole('heading', { name: 'Sorriso Prado' })).toBeVisible();
    // Abre sozinho em 1 segundo (a etiqueta vai para o <head>).
    await expect(page.locator('head meta[http-equiv="refresh"]')).toHaveAttribute('content', /^1;url=https:\/\/wa\.me\/5511987654321\?text=/);
    const botao = page.getByRole('link', { name: 'Falar no WhatsApp' });
    const semCodigo = new URL((await botao.getAttribute('href'))!);
    expect(semCodigo.host).toBe('wa.me');
    expect(semCodigo.pathname).toBe('/5511987654321');
    expect(semCodigo.searchParams.get('text')).toBe('Olá! Vi o anúncio no Google e quero saber mais.');
    expect(await prisma.googleAdClick.count({ where: { tenantId: tenant.id } })).toBe(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/google-link-pagina.png` });

    // Vindo do anúncio: o clique é guardado e o código vai na mensagem.
    await page.goto(`/whatsapp/${tenant.slug}?gclid=Cj0KCQiAe2eteste&campanha=23456789012&anuncio=700000000001`);
    const comCodigo = new URL((await page.getByRole('link', { name: 'Falar no WhatsApp' }).getAttribute('href'))!);
    const codigo = /G-([A-Z2-9]{5})\)$/.exec(comCodigo.searchParams.get('text') ?? '')?.[1];
    expect(codigo).toBeTruthy();
    const clique = await prisma.googleAdClick.findFirst({ where: { tenantId: tenant.id, code: codigo } });
    expect(clique).toMatchObject({ gclid: 'Cj0KCQiAe2eteste', campaignId: '23456789012', adId: '700000000001', usedAt: null });

    // Endereço que não existe.
    expect((await page.goto('/whatsapp/nao-existe-esta-clinica'))?.status()).toBe(404);
  } finally {
    await prisma.googleAdClick.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.whatsAppCloudAccount.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.subscription.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  }
});
