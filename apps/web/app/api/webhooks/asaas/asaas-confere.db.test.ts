import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

/** O que o Asaas responde quando o webhook consulta a cobrança. Trocado em cada teste. */
let noAsaas:
  | { status: string; value: number; deleted?: boolean; dueDate?: string; subscription?: string }
  | 'fora-do-ar' = 'fora-do-ar';
vi.mock('@/lib/asaas', async (original) => {
  const real = await original<typeof import('@/lib/asaas')>();
  return {
    ...real,
    // Nenhum teste fala com o Asaas de verdade.
    isConfigured: () => false,
    getPayment: async (id: string) => {
      if (noAsaas === 'fora-do-ar') throw new real.AsaasError('Asaas respondeu 502.', 502);
      return { id, dueDate: '2026-10-10', ...noAsaas };
    },
  };
});

/**
 * O webhook do Asaas confere a cobrança no próprio Asaas (achado F-09 da
 * auditoria). Antes ele acreditava no corpo do aviso: com o token do webhook
 * vazado, um POST dizendo "pago" liberava o plano de qualquer clínica. Agora
 * a situação e o valor vêm da API do Asaas.
 */
const envFile = resolve(__dirname, '..', '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('webhook do Asaas (banco)', async () => {
  const { prisma, Prisma } = await import('@clinicaiq/db');
  const { POST } = await import('./route');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({
    data: { clerkOrgId: `asaas_${suffix}`, name: 'Asaas teste', slug: `asaas-${suffix}` },
  });
  const assinatura = await prisma.subscription.create({
    data: { tenantId: tenant.id, tier: 'CLINICA', status: 'PAST_DUE', currentPeriodEnd: new Date('2026-10-10'), asaasSubscriptionId: `sub_${suffix}` },
  });
  const cobranca = await prisma.charge.create({
    data: { tenantId: tenant.id, subscriptionId: assinatura.id, asaasChargeId: `pay_${suffix}`, amountCents: 13900, status: 'OVERDUE', dueDate: new Date('2026-10-10') },
  });

  const avisar = (id: string) =>
    POST(
      new Request('http://localhost/api/webhooks/asaas', {
        method: 'POST',
        headers: { 'asaas-access-token': 'token-do-webhook', 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'PAYMENT_RECEIVED', payment: { id, status: 'RECEIVED', value: 139, dueDate: '2026-10-10' } }),
      }),
    );
  const avisoDePago = () => avisar(cobranca.asaasChargeId!);
  const situacao = async () => ({
    assinatura: (await prisma.subscription.findUnique({ where: { id: assinatura.id } }))!.status,
    cobranca: (await prisma.charge.findUnique({ where: { id: cobranca.id } }))!.status,
  });
  const lerAssinatura = async () => (await prisma.subscription.findUnique({ where: { id: assinatura.id } }))!;

  beforeEach(async () => {
    vi.stubEnv('ASAAS_WEBHOOK_TOKEN', 'token-do-webhook');
    await prisma.subscription.update({
      where: { id: assinatura.id },
      data: { status: 'PAST_DUE', termMonths: 3, currentPeriodEnd: new Date('2026-10-10'), paidMonthlyCents: null },
    });
    await prisma.charge.update({ where: { id: cobranca.id }, data: { status: 'OVERDUE', paidAt: null, appliedAt: null, amountCents: 13900, change: Prisma.DbNull } });
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await prisma.charge.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.subscription.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  }, 60_000);

  it('não libera o plano quando o Asaas diz que a cobrança não foi paga', async () => {
    noAsaas = { status: 'OVERDUE', value: 139 };
    await avisoDePago();
    expect(await situacao()).toEqual({ assinatura: 'PAST_DUE', cobranca: 'OVERDUE' });
  });

  it('com o Asaas fora do ar, não muda nada e pede para tentar de novo', async () => {
    noAsaas = 'fora-do-ar';
    const r = await avisoDePago();
    expect(r.status).toBe(503);
    expect(await situacao()).toEqual({ assinatura: 'PAST_DUE', cobranca: 'OVERDUE' });
  });

  it('libera quando o Asaas confirma o pagamento com o valor certo', async () => {
    noAsaas = { status: 'RECEIVED', value: 139 };
    await avisoDePago();
    expect(await situacao()).toEqual({ assinatura: 'ACTIVE', cobranca: 'PAID' });
    const s = await lerAssinatura();
    // O período pago guarda o valor por mês que deixou coberto (R$ 139 por 3 meses).
    expect(s.paidMonthlyCents).toBe(4633);
    expect(s.currentPeriodStart).toEqual(new Date('2026-10-10'));
    expect(s.currentPeriodEnd).toEqual(new Date('2027-01-10'));
    // O prazo fica gravado na cobrança, como foi pago.
    const c = (await prisma.charge.findUnique({ where: { id: cobranca.id } }))!;
    expect(c.appliedAt).not.toBeNull();
    expect(c.change).toEqual({ termMonths: 3 });
  });

  it('fatura reajustada no Asaas depois de trocar de plano: libera e acerta o valor guardado', async () => {
    // Trocar para um plano mais barato baixa a fatura aberta lá (updatePendingPayments).
    noAsaas = { status: 'RECEIVED', value: 99 };
    expect((await avisoDePago()).status).toBe(200);
    expect(await situacao()).toEqual({ assinatura: 'ACTIVE', cobranca: 'PAID' });
    expect((await prisma.charge.findUnique({ where: { id: cobranca.id } }))!.amountCents).toBe(9900);
    expect((await lerAssinatura()).paidMonthlyCents).toBe(3300);
  });

  it('CONFIRMED e depois RECEIVED: o período é aplicado uma vez só', async () => {
    noAsaas = { status: 'CONFIRMED', value: 139 };
    await avisoDePago();
    // No meio do período a clínica pagou a diferença de um plano maior, e trocou o prazo.
    await prisma.subscription.update({ where: { id: assinatura.id }, data: { paidMonthlyCents: 9000, termMonths: 12 } });

    noAsaas = { status: 'RECEIVED', value: 139 };
    expect((await avisoDePago()).status).toBe(200);
    const s = await lerAssinatura();
    expect(s.paidMonthlyCents).toBe(9000);
    expect(s.currentPeriodEnd).toEqual(new Date('2027-01-10'));
  });

  it('aplicada pelo código antigo (sem marca) e avisada de novo: o valor pago no mesmo período não baixa', async () => {
    // Como ficaram as faturas pagas antes desta correção: período já aplicado, sem appliedAt.
    await prisma.subscription.update({
      where: { id: assinatura.id },
      data: { status: 'ACTIVE', currentPeriodStart: new Date('2026-10-10'), currentPeriodEnd: new Date('2027-01-10'), paidMonthlyCents: 9000 },
    });
    noAsaas = { status: 'RECEIVED', value: 139 };
    await avisoDePago();
    const s = await lerAssinatura();
    expect(s.paidMonthlyCents).toBe(9000);
    expect(s.currentPeriodEnd).toEqual(new Date('2027-01-10'));
  });

  it('fatura de um período anterior paga atrasada não volta o período', async () => {
    await prisma.subscription.update({
      where: { id: assinatura.id },
      data: { status: 'ACTIVE', currentPeriodStart: new Date('2027-01-10'), currentPeriodEnd: new Date('2027-04-10'), paidMonthlyCents: 4633 },
    });
    noAsaas = { status: 'RECEIVED', value: 139 };
    await avisoDePago();
    const s = await lerAssinatura();
    expect(s.currentPeriodEnd).toEqual(new Date('2027-04-10'));
    expect(s.currentPeriodStart).toEqual(new Date('2027-01-10'));
    expect((await prisma.charge.findUnique({ where: { id: cobranca.id } }))!.status).toBe('PAID');
  });

  it('usa o prazo guardado na fatura, e não o prazo atual da assinatura', async () => {
    await prisma.charge.update({ where: { id: cobranca.id }, data: { change: { termMonths: 6 } } });
    await prisma.subscription.update({ where: { id: assinatura.id }, data: { termMonths: 12 } });
    noAsaas = { status: 'RECEIVED', value: 600 };
    await avisoDePago();
    const s = await lerAssinatura();
    expect(s.currentPeriodEnd).toEqual(new Date('2027-04-10'));
    expect(s.paidMonthlyCents).toBe(10000);
  });

  it('fatura nova que chega antes de sincronizar: grava com o prazo da assinatura e libera', async () => {
    const id = `pay_nova_${suffix}`;
    noAsaas = { status: 'RECEIVED', value: 139, subscription: assinatura.asaasSubscriptionId!, dueDate: '2026-10-10' };
    expect((await avisar(id)).status).toBe(200);
    const c = (await prisma.charge.findUnique({ where: { asaasChargeId: id } }))!;
    expect(c.status).toBe('PAID');
    expect(c.change).toEqual({ termMonths: 3 });
    expect(c.appliedAt).not.toBeNull();
    expect((await lerAssinatura()).status).toBe('ACTIVE');
    await prisma.charge.delete({ where: { id: c.id } });
  });

  it('contestação no cartão: não volta a cobrança para pendente nem mexe no acesso', async () => {
    noAsaas = { status: 'RECEIVED', value: 139 };
    await avisoDePago();
    noAsaas = { status: 'CHARGEBACK_REQUESTED', value: 139 };
    expect((await avisoDePago()).status).toBe(200);
    expect(await situacao()).toEqual({ assinatura: 'ACTIVE', cobranca: 'REFUNDED' });
    expect((await lerAssinatura()).currentPeriodEnd).toEqual(new Date('2027-01-10'));
  });

  describe('cobrança avulsa da diferença', () => {
    const nova = (change: object = { type: 'coverage', monthlyCents: 9000, label: 'CRM, depois do teste grátis' }) =>
      prisma.charge.create({
        data: {
          tenantId: tenant.id,
          subscriptionId: assinatura.id,
          asaasChargeId: `pay_dif_${suffix}_${Math.random().toString(36).slice(2, 8)}`,
          amountCents: 5000,
          status: 'PENDING',
          dueDate: new Date('2026-10-13'),
          kind: 'DIFFERENCE',
          change,
        },
      });

    it('paga, libera a mudança e não mexe no período nem no status da assinatura', async () => {
      const dif = await nova();
      const antes = await lerAssinatura();
      noAsaas = { status: 'RECEIVED', value: 50 };
      expect((await avisar(dif.asaasChargeId!)).status).toBe(200);
      const depois = await lerAssinatura();
      expect(depois.paidMonthlyCents).toBe(9000);
      expect(depois.status).toBe('PAST_DUE');
      expect(depois.currentPeriodEnd).toEqual(antes.currentPeriodEnd);
      const paga = (await prisma.charge.findUnique({ where: { id: dif.id } }))!;
      expect(paga.status).toBe('PAID');
      expect(paga.appliedAt).not.toBeNull();
      // O valor da diferença não é trocado pelo que veio do Asaas.
      expect(paga.amountCents).toBe(5000);
    });

    it('paga a menos, não libera', async () => {
      const dif = await nova();
      noAsaas = { status: 'RECEIVED', value: 1 };
      await avisar(dif.asaasChargeId!);
      const c = (await prisma.charge.findUnique({ where: { id: dif.id } }))!;
      expect(c.appliedAt).toBeNull();
      expect(c.amountCents).toBe(5000);
    });

    it('vencida, não deixa a clínica inadimplente', async () => {
      const dif = await nova();
      await prisma.subscription.update({ where: { id: assinatura.id }, data: { status: 'ACTIVE' } });
      noAsaas = { status: 'OVERDUE', value: 50 };
      await avisar(dif.asaasChargeId!);
      expect((await lerAssinatura()).status).toBe('ACTIVE');
      expect((await prisma.charge.findUnique({ where: { id: dif.id } }))!.status).toBe('OVERDUE');
    });

    it('erro ao aplicar responde 200 (sem o Asaas tentar para sempre) e a conferência aplica depois', async () => {
      const { refreshDifferences } = await import('@/lib/plan-change');
      // Mudança guardada ilegível: erro que se repetiria a cada aviso.
      const dif = await nova({ type: 'quebrada' });
      noAsaas = { status: 'RECEIVED', value: 50 };
      const r = await avisar(dif.asaasChargeId!);
      expect(r.status).toBe(200);
      let c = (await prisma.charge.findUnique({ where: { id: dif.id } }))!;
      expect(c.status).toBe('PAID');
      expect(c.appliedAt).toBeNull();

      // Corrigida, a conferência da tela (ou a rotina diária) pega a paga e não aplicada.
      await prisma.charge.update({ where: { id: dif.id }, data: { change: { type: 'coverage', monthlyCents: 9500, label: 'CRM' } } });
      const gw = {
        configured: () => true,
        updateValue: vi.fn(async () => undefined),
        createPayment: vi.fn(),
        getPayment: vi.fn(async () => ({ status: 'RECEIVED', value: 50 })),
        deletePayment: vi.fn(async () => undefined),
        getPixCode: vi.fn(async () => null),
      };
      await refreshDifferences(tenant.id, gw);
      c = (await prisma.charge.findUnique({ where: { id: dif.id } }))!;
      expect(c.appliedAt).not.toBeNull();
      expect((await lerAssinatura()).paidMonthlyCents).toBe(9500);
    });
  });

  describe('caminho normal: assina no teste, paga, sobe de plano e paga a diferença', async () => {
    const { requestChange, pendingDifference } = await import('@/lib/plan-change');
    const { planForTerm } = await import('@/lib/terms');
    const essencial = await prisma.plan.findUniqueOrThrow({ where: { tier: 'ESSENCIAL' } });
    const profissional = await prisma.plan.findUniqueOrThrow({ where: { tier: 'PROFISSIONAL' } });
    const ess3 = planForTerm(essencial, 3).monthlyPriceCents;
    const pro3 = planForTerm(profissional, 3).monthlyPriceCents;

    const sfx = `${suffix}n`;
    const clinica = await prisma.tenant.create({ data: { clerkOrgId: `normal_${sfx}`, name: 'Normal', slug: `normal-${sfx}` } });
    const dona = await prisma.user.create({ data: { tenantId: clinica.id, name: 'Dona', email: `dona-${sfx}@teste.local`, role: 'OWNER' } });
    // Assinou no teste: o Asaas cobra no fim do teste, daqui a 10 dias.
    const fimDoTeste = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 10));
    const diaDoTeste = fimDoTeste.toISOString().slice(0, 10);
    const sub = await prisma.subscription.create({
      data: {
        tenantId: clinica.id,
        tier: 'ESSENCIAL',
        status: 'TRIALING',
        termMonths: 3,
        trialEndsAt: new Date(fimDoTeste.getTime() + 15 * 3_600_000),
        currentPeriodEnd: fimDoTeste,
        asaasSubscriptionId: `sub_normal_${sfx}`,
        asaasCustomerId: `cus_normal_${sfx}`,
        billedValueCents: ess3 * 3,
      },
    });
    const periodo = await prisma.charge.create({
      data: {
        tenantId: clinica.id,
        subscriptionId: sub.id,
        asaasChargeId: `pay_normal_${sfx}`,
        amountCents: ess3 * 3,
        status: 'PENDING',
        dueDate: fimDoTeste,
        change: { termMonths: 3 },
      },
    });
    const criadas: { id: string; valueCents: number; dueDate: Date }[] = [];
    const gw = {
      configured: () => true,
      updateValue: vi.fn(async () => undefined),
      createPayment: vi.fn(async (i: { valueCents: number; dueDate: Date }) => {
        const id = `pay_normal_dif_${criadas.length}_${sfx}`;
        criadas.push({ id, ...i });
        return { id, invoiceUrl: `https://asaas.test/i/${id}` };
      }),
      getPayment: vi.fn(async () => ({ status: 'PENDING', value: 0 })),
      deletePayment: vi.fn(async () => undefined),
      getPixCode: vi.fn(async () => 'pix'),
    };
    const ler = () => prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    const subirParaPro = { type: 'plan' as const, tier: 'PROFISSIONAL' as const, product: 'AGENDA' as const, months: 3 as const, userId: dona.id };

    afterAll(async () => {
      await prisma.charge.deleteMany({ where: { tenantId: clinica.id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: clinica.id } });
      await prisma.user.deleteMany({ where: { tenantId: clinica.id } });
      await prisma.subscription.deleteMany({ where: { tenantId: clinica.id } });
      await prisma.tenant.delete({ where: { id: clinica.id } });
    }, 60_000);

    it('no teste, ainda sem pagar, subir de plano não tem diferença', async () => {
      expect(await requestChange(clinica.id, subirParaPro, gw)).toEqual({ status: 'free' });
      expect(gw.createPayment).not.toHaveBeenCalled();
    });

    it('o PIX do período (pago durante o teste) libera o período a partir do fim do teste', async () => {
      noAsaas = { status: 'RECEIVED', value: (ess3 * 3) / 100, dueDate: diaDoTeste };
      expect((await avisar(periodo.asaasChargeId!)).status).toBe(200);
      const s = await ler();
      expect(s.status).toBe('ACTIVE');
      expect(s.trialEndsAt).toBeNull();
      expect(s.currentPeriodStart).toEqual(fimDoTeste);
      expect(s.currentPeriodEnd.getTime()).toBeGreaterThan(fimDoTeste.getTime());
      expect(s.paidMonthlyCents).toBe(ess3);
      expect((await prisma.charge.findUniqueOrThrow({ where: { id: periodo.id } })).amountCents).toBe(ess3 * 3);
    });

    it('subir de plano cobra a diferença do período inteiro e não muda o plano antes de pagar', async () => {
      const r = await requestChange(clinica.id, subirParaPro, gw);
      expect(r.status).toBe('pending');
      if (r.status !== 'pending') return;
      // O período ainda não começou: a diferença é do período inteiro.
      expect(r.charge.amountCents).toBe((pro3 - ess3) * 3);
      expect(criadas[0]!.valueCents).toBe((pro3 - ess3) * 3);
      expect(criadas[0]!.dueDate.getTime() - Date.now()).toBeLessThanOrEqual(3 * 86_400_000 + 5_000);
      expect((await ler()).tier).toBe('ESSENCIAL');
      // Clique de novo: a mesma cobrança.
      const de2 = await requestChange(clinica.id, subirParaPro, gw);
      expect(de2.status === 'pending' && de2.charge.id).toBe(r.charge.id);
      expect(gw.createPayment).toHaveBeenCalledTimes(1);
    });

    it('a diferença paga libera o plano novo, e o aviso repetido do período não baixa o valor pago', async () => {
      const dif = (await pendingDifference(clinica.id))!;
      noAsaas = { status: 'RECEIVED', value: dif.amountCents / 100, dueDate: diaDoTeste };
      expect((await avisar(criadas[0]!.id)).status).toBe(200);
      let s = await ler();
      expect(s.tier).toBe('PROFISSIONAL');
      expect(s.paidMonthlyCents).toBe(pro3);
      expect(s.status).toBe('ACTIVE');
      const paga = await prisma.charge.findUniqueOrThrow({ where: { id: dif.id } });
      expect(paga.status).toBe('PAID');
      expect(paga.appliedAt).not.toBeNull();

      // O Asaas avisa de novo o PIX do período.
      noAsaas = { status: 'RECEIVED', value: (ess3 * 3) / 100, dueDate: diaDoTeste };
      expect((await avisar(periodo.asaasChargeId!)).status).toBe(200);
      s = await ler();
      expect(s.paidMonthlyCents).toBe(pro3);
      expect(s.tier).toBe('PROFISSIONAL');
      expect(s.currentPeriodStart).toEqual(fimDoTeste);
    });
  });
});
