import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * A diferença cobrada no meio de um período já pago, contra o banco de
 * desenvolvimento e com o Asaas simulado: a mudança só vale depois de paga.
 */
const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('diferença no meio do período (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const {
    applyPaidDifference,
    cancelDifference,
    extraSeatCovered,
    pendingDifference,
    planDifferences,
    quoteChange,
    reconcileDifferences,
    refreshDifferences,
    requestChange,
  } = await import('./plan-change');
  const { planForTerm } = await import('./terms');
  const { differenceCents, runningPeriod } = await import('./proration');

  // Um ano pago de 08/12/2026 a 08/12/2027; "hoje" é 10/01/2027.
  const inicio = new Date('2026-12-08T00:00:00.000Z');
  const fim = new Date('2027-12-08T00:00:00.000Z');
  const agora = new Date('2027-01-10T12:00:00.000Z');

  const essencial = await prisma.plan.findUniqueOrThrow({ where: { tier: 'ESSENCIAL' } });
  const profissional = await prisma.plan.findUniqueOrThrow({ where: { tier: 'PROFISSIONAL' } });
  const agendaEssencial = planForTerm(essencial, 12).monthlyPriceCents;
  const pro = planForTerm(profissional, 12);

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `dif_${suffix}`, name: 'Diferença', slug: `dif-${suffix}` } });
  const sub = await prisma.subscription.create({
    data: {
      tenantId: tenant.id,
      tier: 'ESSENCIAL',
      status: 'ACTIVE',
      termMonths: 12,
      currentPeriodStart: inicio,
      currentPeriodEnd: fim,
      asaasSubscriptionId: `sub_dif_${suffix}`,
      asaasCustomerId: `cus_dif_${suffix}`,
      billedValueCents: agendaEssencial * 12,
    },
  });
  let n = 0;
  const mk = (role: 'OWNER' | 'RECEPTIONIST' = 'RECEPTIONIST') => {
    n += 1;
    return prisma.user.create({ data: { tenantId: tenant.id, name: `pessoa${n}`, email: `p${n}-${suffix}@teste.local`, role } });
  };
  const dono = await mk('OWNER');

  /** O Asaas de mentira: guarda o que foi criado, removido e enviado. */
  const criadas: { id: string; valueCents: number; description: string; dueDate: Date }[] = [];
  const removidas: string[] = [];
  const situacao = new Map<string, string>();
  const asaas = {
    configured: () => true,
    updateValue: vi.fn(async () => undefined),
    createPayment: vi.fn(async (i: { valueCents: number; description: string; dueDate: Date }) => {
      const id = `pay_dif_${criadas.length}_${suffix}`;
      criadas.push({ id, ...i });
      return { id, invoiceUrl: `https://asaas.test/i/${id}` };
    }),
    getPayment: vi.fn(async (id: string) => {
      const c = criadas.find((x) => x.id === id)!;
      return { status: situacao.get(id) ?? 'PENDING', value: c.valueCents / 100 };
    }),
    deletePayment: vi.fn(async (id: string) => {
      removidas.push(id);
    }),
    getPixCode: vi.fn(async (id: string) => `pix-${id}`),
  };
  const assinatura = () => prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
  const periodo = () => runningPeriod({ status: 'ACTIVE', currentPeriodStart: inicio, currentPeriodEnd: fim, paidMonthlyCents: agendaEssencial }, agora)!;
  const subir = { type: 'plan' as const, tier: 'PROFISSIONAL' as const, product: 'AGENDA' as const, months: 12 as const, userId: dono.id };

  afterAll(async () => {
    await prisma.charge.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.user.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.subscription.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.delete({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  it('sem período pago registrado, não há diferença: a troca vale na hora', async () => {
    expect(await quoteChange(tenant.id, subir, agora)).toBeNull();
    expect(await planDifferences(tenant.id, agora)).toBeNull();
    expect(await requestChange(tenant.id, subir, asaas, agora)).toEqual({ status: 'free' });
    expect(asaas.createPayment).not.toHaveBeenCalled();
    await prisma.subscription.update({ where: { id: sub.id }, data: { paidMonthlyCents: agendaEssencial } });
  });

  it('subir de plano abre a cobrança da diferença e não muda o plano', async () => {
    const esperado = differenceCents(periodo(), pro.monthlyPriceCents, agora);
    expect(esperado).toBeGreaterThan(0);
    expect((await planDifferences(tenant.id, agora))?.byPlan['PROFISSIONAL:AGENDA']).toBe(esperado);
    expect((await planDifferences(tenant.id, agora))?.byPlan['ESSENCIAL:AGENDA']).toBe(0);

    const r = await requestChange(tenant.id, subir, asaas, agora);
    expect(r.status).toBe('pending');
    if (r.status !== 'pending') return;
    expect(r.charge.amountCents).toBe(esperado);
    expect(r.charge.label).toBe(`Agenda ${profissional.name}`);
    expect(r.charge.pixPayload).toBe(`pix-${criadas[0]!.id}`);
    expect(criadas[0]!.valueCents).toBe(esperado);
    expect(criadas[0]!.description).toContain('diferença até 08/12/2027');
    // Vence em 3 dias.
    expect(Math.round((criadas[0]!.dueDate.getTime() - agora.getTime()) / 86_400_000)).toBe(3);
    expect((await assinatura()).tier).toBe('ESSENCIAL');
  });

  it('pedir a mesma mudança de novo devolve a mesma cobrança', async () => {
    const antes = await pendingDifference(tenant.id);
    const r = await requestChange(tenant.id, subir, asaas, agora);
    expect(r.status === 'pending' && r.charge.id).toBe(antes!.id);
    expect(asaas.createPayment).toHaveBeenCalledTimes(1);
  });

  it('outra mudança espera: só uma aguarda pagamento por vez', async () => {
    const r = await requestChange(tenant.id, { type: 'crm', userId: dono.id }, asaas, agora);
    expect(r.status).toBe('blocked');
    expect(r.status === 'blocked' && r.message).toContain(`Agenda ${profissional.name}`);
  });

  it('paga, a mudança vale: plano novo, período cobrindo o valor novo e renovação acertada', async () => {
    const c = (await pendingDifference(tenant.id))!;
    situacao.set(criadas[0]!.id, 'RECEIVED');
    await refreshDifferences(tenant.id, asaas, agora);

    const s = await assinatura();
    expect(s.tier).toBe('PROFISSIONAL');
    expect(s.paidMonthlyCents).toBe(pro.monthlyPriceCents);
    expect(s.billedValueCents).toBe(pro.monthlyPriceCents * 12);
    expect(asaas.updateValue).toHaveBeenLastCalledWith(sub.asaasSubscriptionId, pro.monthlyPriceCents * 12, profissional.name, expect.stringContaining('12 meses'), 'YEARLY');
    const paga = await prisma.charge.findUniqueOrThrow({ where: { id: c.id } });
    expect(paga.status).toBe('PAID');
    expect(paga.appliedAt).not.toBeNull();
    expect(await pendingDifference(tenant.id)).toBeNull();
    // Avisado de novo, não aplica duas vezes.
    expect(await applyPaidDifference(c.id, asaas, agora)).toBe(false);
  });

  it('descer de plano não tem diferença, e o que foi pago continua valendo', async () => {
    const descer = { ...subir, tier: 'ESSENCIAL' as const };
    expect((await quoteChange(tenant.id, descer, agora))?.cents).toBe(0);
    expect(await requestChange(tenant.id, descer, asaas, agora)).toEqual({ status: 'free' });
  });

  it('ligar o CRM depois de já ter usado o teste: liga só depois de pagar', async () => {
    await prisma.subscription.update({ where: { id: sub.id }, data: { crmTrialEndsAt: new Date('2026-06-01') } });
    const r = await requestChange(tenant.id, { type: 'crm', userId: dono.id }, asaas, agora);
    expect(r.status).toBe('pending');
    if (r.status !== 'pending') return;
    const comCrm = pro.monthlyPriceCents + pro.crmPackagePriceCents + Math.max(0, 1 - pro.crmIncludedSeats) * pro.crmSeatPriceCents;
    expect(r.charge.amountCents).toBe(differenceCents({ ...periodo(), paidMonthlyCents: pro.monthlyPriceCents }, comCrm, agora));
    expect((await assinatura()).crmEnabled).toBe(false);

    situacao.set(criadas.at(-1)!.id, 'CONFIRMED');
    await refreshDifferences(tenant.id, asaas, agora);
    const s = await assinatura();
    expect(s.crmEnabled).toBe(true);
    expect(s.paidMonthlyCents).toBe(comCrm);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: dono.id } })).crmSeat).toBe(true);
  });

  it('acesso ao CRM além do incluído: junta as pessoas numa cobrança só e libera ao pagar', async () => {
    // Enche o que o plano inclui (o dono já tem acesso).
    for (let i = 1; i < pro.crmIncludedSeats; i += 1) {
      const p = await mk();
      await prisma.user.update({ where: { id: p.id }, data: { crmSeat: true } });
    }
    expect(await extraSeatCovered(tenant.id, agora)).toBe(false);
    const ana = await mk();
    const bia = await mk();

    const um = await requestChange(tenant.id, { type: 'seats', userIds: [ana.id], actorId: dono.id }, asaas, agora);
    expect(um.status).toBe('pending');
    const primeira = criadas.at(-1)!;
    const dois = await requestChange(tenant.id, { type: 'seats', userIds: [bia.id], actorId: dono.id }, asaas, agora);
    expect(dois.status).toBe('pending');
    if (um.status !== 'pending' || dois.status !== 'pending') return;

    // A primeira cobrança saiu; a nova vale pelas duas pessoas.
    expect(removidas).toContain(primeira.id);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: um.charge.id } })).status).toBe('CANCELLED');
    expect(dois.charge.userIds.sort()).toEqual([ana.id, bia.id].sort());
    // O dobro, a menos de um centavo de arredondamento.
    expect(Math.abs(dois.charge.amountCents - um.charge.amountCents * 2)).toBeLessThanOrEqual(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ana.id } })).crmSeat).toBe(false);

    situacao.set(criadas.at(-1)!.id, 'RECEIVED');
    await refreshDifferences(tenant.id, asaas, agora);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ana.id } })).crmSeat).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: bia.id } })).crmSeat).toBe(true);
  });

  it('desistir remove a cobrança e nada muda', async () => {
    const caio = await mk();
    const r = await requestChange(tenant.id, { type: 'seats', userIds: [caio.id], actorId: dono.id }, asaas, agora);
    expect(r.status).toBe('pending');
    if (r.status !== 'pending') return;
    expect(await cancelDifference(tenant.id, r.charge.id, dono.id, asaas)).toEqual({ ok: true });
    expect(removidas).toContain(criadas.at(-1)!.id);
    expect(await pendingDifference(tenant.id)).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: caio.id } })).crmSeat).toBe(false);
  });

  it('teste do CRM que acaba no meio do período: cobra a diferença e, sem pagamento, desliga o CRM', async () => {
    // O período pago só cobria a agenda; o teste do CRM acabou em 05/01/2027.
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { paidMonthlyCents: pro.monthlyPriceCents, crmEnabled: true, crmTrialEndsAt: new Date('2027-01-05T00:00:00.000Z') },
    });
    await reconcileDifferences(tenant.id, asaas, agora);
    const c = await pendingDifference(tenant.id);
    expect(c?.type).toBe('coverage');
    expect(c?.label).toBe('CRM, depois do teste grátis');
    // Dessa a clínica não desiste: para não pagar, desliga o CRM.
    expect((await cancelDifference(tenant.id, c!.id, dono.id, asaas)).ok).toBe(false);

    // Rodar de novo no dia seguinte não abre outra.
    const antes = criadas.length;
    await reconcileDifferences(tenant.id, asaas, new Date(agora.getTime() + 86_400_000));
    expect(criadas.length).toBe(antes);
    expect((await assinatura()).crmEnabled).toBe(true);

    // Passou o vencimento (3 dias) e a tolerância (7): sai a cobrança e o CRM.
    situacao.set(criadas.at(-1)!.id, 'OVERDUE');
    await reconcileDifferences(tenant.id, asaas, new Date(agora.getTime() + 11 * 86_400_000));
    expect((await assinatura()).crmEnabled).toBe(false);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: c!.id } })).status).toBe('CANCELLED');
    expect(removidas).toContain(criadas.at(-1)!.id);
    expect(await pendingDifference(tenant.id)).toBeNull();
  });

  it('o valor da renovação na tela é o mesmo da cobrança, com quem passa do incluído no CRM', async () => {
    const { billingFor, monthlyQuoter } = await import('@/crm/addon');
    const { modulesOf } = await import('./products');
    const quote = await monthlyQuoter(tenant.id, agora);
    for (const product of ['COMPLETO', 'AGENDA', 'CRM'] as const) {
      for (const months of [3, 6, 12]) {
        const cobranca = await billingFor(tenant.id, profissional, modulesOf(product), agora, months);
        expect(quote({ plan: profissional, modules: modulesOf(product), months })).toBe(cobranca.monthlyCents);
      }
    }
  });

  it('vencimento da diferença: no máximo na véspera do fim do período, nunca no passado', async () => {
    const { differenceDueDate } = await import('./plan-change');
    const fimP = new Date('2027-12-08T00:00:00.000Z');
    expect(differenceDueDate(new Date('2027-12-06T12:00:00.000Z'), fimP)).toEqual(new Date('2027-12-07T00:00:00.000Z'));
    const hoje = new Date('2027-12-07T12:00:00.000Z');
    expect(differenceDueDate(hoje, fimP)).toEqual(hoje);
    expect(differenceDueDate(agora, fimP).getTime() - agora.getTime()).toBe(3 * 86_400_000);
  });

  it('clique duplo abre uma cobrança só', async () => {
    await prisma.subscription.update({ where: { id: sub.id }, data: { tier: 'ESSENCIAL', paidMonthlyCents: agendaEssencial, crmEnabled: false } });
    const antes = asaas.createPayment.mock.calls.length;
    const [a, b] = await Promise.all([requestChange(tenant.id, subir, asaas, agora), requestChange(tenant.id, subir, asaas, agora)]);
    expect(a.status).toBe('pending');
    expect(b.status).toBe('pending');
    if (a.status !== 'pending' || b.status !== 'pending') return;
    expect(a.charge.id).toBe(b.charge.id);
    expect(asaas.createPayment.mock.calls.length).toBe(antes + 1);
    expect(await prisma.charge.count({ where: { tenantId: tenant.id, kind: 'DIFFERENCE', status: 'PENDING', appliedAt: null } })).toBe(1);
    // A cobrança guarda o fim do período cotado.
    const c = await prisma.charge.findUniqueOrThrow({ where: { id: a.charge.id } });
    expect((c.change as { periodEnd?: string }).periodEnd).toBe(fim.toISOString());
    expect(c.asaasChargeId).toBe(criadas.at(-1)!.id);
  });

  it('diferença paga depois da renovação: o plano muda, mas o valor pago do período novo não sobe', async () => {
    const c = (await pendingDifference(tenant.id))!;
    // Renovou (período novo pago no plano antigo) antes de a diferença ser paga.
    const fimNovo = new Date('2028-12-08T00:00:00.000Z');
    await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodStart: fim, currentPeriodEnd: fimNovo } });
    const pagaEm = new Date('2027-12-09T12:00:00.000Z');
    situacao.set(criadas.at(-1)!.id, 'RECEIVED');
    await refreshDifferences(tenant.id, asaas, pagaEm);

    const s = await assinatura();
    expect(s.tier).toBe('PROFISSIONAL');
    expect(s.paidMonthlyCents).toBe(agendaEssencial);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: c.id } })).appliedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { tenantId: tenant.id, action: 'PLAN_DIFFERENCE_AFTER_RENEWAL' } })).toBe(1);
    // Na próxima mudança, a diferença é calculada contra o que o período novo pagou.
    expect((await quoteChange(tenant.id, { ...subir, tier: 'CLINICA' }, pagaEm))?.period.paidMonthlyCents).toBe(agendaEssencial);
    await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodStart: inicio, currentPeriodEnd: fim } });
  });

  it('trocar para um produto sem o CRM remove a cobrança do CRM depois do teste', async () => {
    const { applyProduct } = await import('./plan-change');
    await prisma.subscription.update({ where: { id: sub.id }, data: { clinicEnabled: true, crmEnabled: true } });
    const id = `pay_cov_${suffix}`;
    const cov = await prisma.charge.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: sub.id,
        kind: 'DIFFERENCE',
        change: { type: 'coverage', monthlyCents: 1, label: 'CRM, depois do teste grátis' },
        amountCents: 900,
        status: 'PENDING',
        dueDate: agora,
        asaasChargeId: id,
      },
    });
    await applyProduct(tenant.id, dono.id, 'AGENDA', asaas);
    expect((await assinatura()).crmEnabled).toBe(false);
    expect((await prisma.charge.findUniqueOrThrow({ where: { id: cov.id } })).status).toBe('CANCELLED');
    expect(removidas).toContain(id);
  });
});
