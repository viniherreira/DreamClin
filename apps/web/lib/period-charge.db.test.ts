import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * Cobrança do período: voltar depois de deixar vencer (sem nova tolerância de
 * graça) e faturas abertas removidas ao cancelar. Banco de desenvolvimento, sem Asaas.
 */
const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('cobrança do período (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { dropOpenPeriodCharges, lapsedBefore, setOpenPeriodTerm } = await import('./period-charge');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `per_${suffix}`, name: 'Período', slug: `per-${suffix}` } });
  const sub = await prisma.subscription.create({
    data: { tenantId: tenant.id, tier: 'ESSENCIAL', status: 'SUSPENDED', currentPeriodEnd: new Date('2026-11-01'), trialEndsAt: new Date('2026-11-01') },
  });
  const fatura = (status: 'PENDING' | 'OVERDUE' | 'PAID' | 'CANCELLED', id: string, paidAt: Date | null = null) =>
    prisma.charge.create({
      data: { tenantId: tenant.id, subscriptionId: sub.id, asaasChargeId: `${id}_${suffix}`, amountCents: 30000, status, dueDate: new Date('2026-11-01'), paidAt },
    });

  afterAll(async () => {
    await prisma.charge.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.subscription.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  }, 60_000);

  it('teste acabado sem nunca ter assinado não conta como voltar depois de vencer', async () => {
    expect(await lapsedBefore({ id: sub.id, status: 'SUSPENDED', cancelledAt: null })).toBe(false);
    expect(await lapsedBefore({ id: sub.id, status: 'TRIALING', cancelledAt: null })).toBe(false);
  });

  it('cancelada, ou com fatura vencida ou removida sem pagar, conta', async () => {
    expect(await lapsedBefore({ id: sub.id, status: 'CANCELLED', cancelledAt: new Date() })).toBe(true);
    const paga = await fatura('PAID', 'paga', new Date('2026-08-01'));
    // Já teve cobrança e está suspensa.
    expect(await lapsedBefore({ id: sub.id, status: 'SUSPENDED', cancelledAt: null })).toBe(true);
    expect(await lapsedBefore({ id: sub.id, status: 'ACTIVE', cancelledAt: null })).toBe(false);
    await fatura('OVERDUE', 'vencida');
    expect(await lapsedBefore({ id: sub.id, status: 'ACTIVE', cancelledAt: null })).toBe(true);
    await prisma.charge.delete({ where: { id: paga.id } });
  });

  it('prazo das faturas abertas acompanha a assinatura; a paga fica como foi', async () => {
    const aberta = await fatura('PENDING', 'aberta');
    const paga = await fatura('PAID', 'paga2', new Date());
    await setOpenPeriodTerm(sub.id, 12);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: aberta.id } })).change).toEqual({ termMonths: 12 });
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: paga.id } })).change).toBeNull();
  });

  it('ao cancelar, as faturas abertas saem no Asaas; a recusada fica aberta, a que já não existe conta como removida', async () => {
    await prisma.charge.updateMany({ where: { tenantId: tenant.id }, data: { status: 'PAID' } });
    const a = await fatura('PENDING', 'a');
    const b = await fatura('OVERDUE', 'b');
    const c = await fatura('PENDING', 'c');
    const apagar = vi.fn(async (id: string) => {
      if (id.startsWith('b_')) throw Object.assign(new Error('não existe'), { status: 404 });
      if (id.startsWith('c_')) throw Object.assign(new Error('fora do ar'), { status: 502 });
    });
    expect(await dropOpenPeriodCharges(sub.id, apagar)).toBe(2);
    expect(apagar).toHaveBeenCalledTimes(3);
    const status = async (id: string) => (await prisma.charge.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(a.id)).toBe('CANCELLED');
    expect(await status(b.id)).toBe('CANCELLED');
    expect(await status(c.id)).toBe('PENDING');
  });
});
