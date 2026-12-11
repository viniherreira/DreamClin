import { test, expect } from '@playwright/test';
import { encrypt, prisma, type Prisma } from '@clinicaiq/db';
import { E2E_TENANT_SLUG } from '../support/seed';

/**
 * Várias contas de anúncios: com duas contas da Meta e duas do Google ligadas,
 * o cartão de Canais mostra as duas pelo nome. As contas entram direto nas
 * configurações da clínica de teste (a janela da Meta e a do Google não abrem
 * aqui) e voltam ao que eram no fim.
 */

const SHOTS = process.env.E2E_SHOTS;

test('Canais mostra as várias contas de anúncios ligadas', async ({ page }) => {
  const key = process.env.ENCRYPTION_MASTER_KEY!;
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: E2E_TENANT_SLUG }, select: { id: true, settings: true } });
  const antes = (tenant.settings && typeof tenant.settings === 'object' ? tenant.settings : {}) as Record<string, unknown>;
  const agora = new Date().toISOString();
  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      settings: {
        ...antes,
        ads: {
          tokenEncrypted: encrypt('token-de-teste', key, tenant.id),
          accounts: [
            { id: '3745555152329524', name: 'CA clínica', currency: 'BRL' },
            { id: '350015125661419', name: 'CA filial', currency: 'BRL' },
          ],
          connectedAt: agora,
        },
        googleAds: {
          refreshTokenEncrypted: encrypt('renovacao-de-teste', key, tenant.id),
          accounts: [
            { id: '1111111111', name: 'Clínica Sorriso', currency: 'BRL' },
            { id: '2222222222', loginCustomerId: '9999999999', name: 'Filial Centro', currency: 'BRL' },
          ],
          connectedAt: agora,
        },
      } as Prisma.InputJsonValue,
    },
  });

  try {
    await page.goto('/crm/whatsapp');
    const meta = page.getByRole('region', { name: 'Gerenciador de Anúncios' });
    await expect(meta).toContainText('2 contas: CA clínica e CA filial');
    await expect(meta.getByRole('button', { name: 'Escolher contas' })).toBeVisible();
    const google = page.getByRole('region', { name: 'Google Ads' });
    await expect(google).toContainText('2 contas: Clínica Sorriso e Filial Centro');
    if (SHOTS) await meta.screenshot({ path: `${SHOTS}/anuncios-varias-contas-canais.png` });
  } finally {
    const depois = await prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id }, select: { settings: true } });
    const atual = { ...(depois.settings as Record<string, unknown>) };
    for (const k of ['ads', 'googleAds'] as const) {
      if (antes[k] === undefined) delete atual[k];
      else atual[k] = antes[k];
    }
    await prisma.tenant.update({ where: { id: tenant.id }, data: { settings: atual as Prisma.InputJsonValue } });
  }
});
