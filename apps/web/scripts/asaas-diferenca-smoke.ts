/**
 * A diferença no meio do período contra o Asaas de teste (sandbox) e o banco
 * local: cria uma assinatura anual de verdade no sandbox, sobe de plano, paga a
 * diferença (recebimento em dinheiro, que o sandbox aceita), confere que a
 * mudança valeu e que a renovação no Asaas passou para o valor novo. Depois
 * abre outra diferença, desiste e confere que a cobrança sumiu do Asaas.
 * No fim, cancela tudo no Asaas e apaga o que criou no banco local.
 *
 *   pnpm --filter @clinicaiq/web exec tsx --conditions=react-server --env-file=.env.local scripts/asaas-diferenca-smoke.ts
 *
 * Só roda com o Asaas de teste e com o banco local.
 */
import { prisma } from '@clinicaiq/db';
import { cancelSubscription, createSubscription, ensureCustomer, getPayment, isConfigured, isSandbox } from '../lib/asaas';
import { cancelDifference, pendingDifference, refreshDifferences, requestChange } from '../lib/plan-change';
import { periodTotalCents, planForTerm, termOf } from '../lib/terms';

const brl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
const SANDBOX = 'https://api-sandbox.asaas.com/v3';
const DAY = 86_400_000;

/** Chamadas que só existem para o teste (confirmar em dinheiro, ler a assinatura). */
async function sandbox<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${SANDBOX}${path}`, {
    ...init,
    headers: { access_token: process.env.ASAAS_API_KEY!, 'content-type': 'application/json', 'User-Agent': 'DreamClin' },
  });
  const body = (await res.json()) as T & { errors?: { description: string }[] };
  if (!res.ok || body.errors?.length) throw new Error(`Asaas ${path}: ${body.errors?.[0]?.description ?? res.status}`);
  return body;
}

function confere(ok: boolean, texto: string) {
  console.log(`   ${ok ? 'OK' : 'FALHOU'}: ${texto}`);
  if (!ok) process.exitCode = 1;
}

async function main() {
  if (!isConfigured()) throw new Error('Falta ASAAS_API_KEY no apps/web/.env.local (a chave do Asaas de teste).');
  if (!isSandbox()) throw new Error('ASAAS_ENV=production: este teste cria cobranças. Abortado.');
  const banco = process.env.DATABASE_URL ?? '';
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(banco)) throw new Error('DATABASE_URL não é o banco local. Abortado.');
  console.log('ambiente: Asaas de teste + banco local\n');

  const essencial = await prisma.plan.findUniqueOrThrow({ where: { tier: 'ESSENCIAL' } });
  const profissional = await prisma.plan.findUniqueOrThrow({ where: { tier: 'PROFISSIONAL' } });
  const ano = termOf(12);
  const mesEssencial = planForTerm(essencial, 12).monthlyPriceCents;
  const mesPro = planForTerm(profissional, 12).monthlyPriceCents;

  const suffix = Date.now().toString(36);
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `smk_${suffix}`, name: 'Clínica Teste Diferença', slug: `smk-dif-${suffix}` } });
  let asaasSub: string | null = null;

  try {
    console.log('1. cliente e assinatura anual (Agenda Essencial) no Asaas de teste…');
    const customerId = await ensureCustomer({ tenantId: tenant.id, name: 'Clínica Teste Diferença', cpfCnpj: '24971563792', email: 'teste@dreamclin.com' });
    const sub = await createSubscription({
      customerId,
      tenantId: tenant.id,
      priceCents: periodTotalCents(essencial.monthlyPriceCents, 12),
      planName: `Agenda ${essencial.name}`,
      billingType: 'PIX',
      cycle: ano.cycle,
      description: 'DreamClin: teste da diferença, 12 meses',
    });
    asaasSub = sub.id;
    console.log(`   assinatura ${sub.id} · ${brl(Math.round(sub.value * 100))} por ano`);

    // Um ano já pago, começado há 30 dias.
    const inicio = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - 30 * DAY);
    const fim = new Date(inicio);
    fim.setUTCFullYear(fim.getUTCFullYear() + 1);
    await prisma.subscription.create({
      data: {
        tenantId: tenant.id,
        tier: 'ESSENCIAL',
        status: 'ACTIVE',
        termMonths: 12,
        currentPeriodStart: inicio,
        currentPeriodEnd: fim,
        asaasSubscriptionId: sub.id,
        asaasCustomerId: customerId,
        billedValueCents: mesEssencial * 12,
        paidMonthlyCents: mesEssencial,
      },
    });
    const dono = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Dono Teste', email: `dono-${suffix}@teste.local`, role: 'OWNER' } });

    console.log('2. subindo para o Profissional no meio do ano…');
    const r = await requestChange(tenant.id, { type: 'plan', tier: 'PROFISSIONAL', product: 'AGENDA', months: 12, userId: dono.id });
    confere(r.status === 'pending', `abriu a cobrança da diferença (${r.status})`);
    if (r.status !== 'pending') return;
    console.log(`   diferença: ${brl(r.charge.amountCents)} · vence ${r.charge.dueDate} · fatura ${r.charge.invoiceUrl ?? '(sem link)'}`);
    confere(Boolean(r.charge.pixPayload), 'veio o código PIX');
    const local = await prisma.charge.findUniqueOrThrow({ where: { id: r.charge.id } });
    const noAsaas = await getPayment(local.asaasChargeId!);
    confere(Math.round(noAsaas.value * 100) === r.charge.amountCents, `o Asaas tem a cobrança com o mesmo valor (${noAsaas.status})`);
    confere((await prisma.subscription.findFirstOrThrow({ where: { tenantId: tenant.id } })).tier === 'ESSENCIAL', 'antes de pagar, o plano não mudou');

    console.log('3. pagando a diferença (recebimento em dinheiro no sandbox)…');
    await sandbox(`/payments/${local.asaasChargeId}/receiveInCash`, {
      method: 'POST',
      body: JSON.stringify({ paymentDate: new Date().toISOString().slice(0, 10), value: r.charge.amountCents / 100, notifyCustomer: false }),
    });
    await refreshDifferences(tenant.id);
    const depois = await prisma.subscription.findFirstOrThrow({ where: { tenantId: tenant.id } });
    confere(depois.tier === 'PROFISSIONAL', 'depois de paga, o plano virou Profissional');
    confere(depois.paidMonthlyCents === mesPro, `o período passou a cobrir ${brl(mesPro)} por mês`);
    const renovacao = await sandbox<{ value: number; cycle: string }>(`/subscriptions/${sub.id}`);
    confere(Math.round(renovacao.value * 100) === mesPro * 12 && renovacao.cycle === 'YEARLY', `a renovação no Asaas foi para ${brl(Math.round(renovacao.value * 100))} por ano`);

    console.log('4. outra diferença (ligar o CRM) e desistir…');
    const crm = await requestChange(tenant.id, { type: 'crm', userId: dono.id });
    confere(crm.status === 'pending', `abriu a cobrança do CRM (${crm.status})`);
    if (crm.status === 'pending') {
      const c = await prisma.charge.findUniqueOrThrow({ where: { id: crm.charge.id } });
      const desistiu = await cancelDifference(tenant.id, crm.charge.id, dono.id);
      confere(desistiu.ok, 'desistiu da mudança');
      const removida = await getPayment(c.asaasChargeId!).catch(() => ({ deleted: true, status: 'DELETED' }));
      confere(Boolean(removida.deleted) || removida.status === 'DELETED', 'a cobrança saiu do Asaas');
      confere((await pendingDifference(tenant.id)) === null, 'não sobrou nada aguardando pagamento');
    }
  } finally {
    console.log('5. limpando…');
    if (asaasSub) await cancelSubscription(asaasSub).catch((e) => console.log(`   não cancelou a assinatura de teste: ${e.message}`));
    const t = { tenantId: tenant.id };
    await prisma.charge.deleteMany({ where: t });
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.user.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.tenant.delete({ where: { id: tenant.id } });
    await prisma.$disconnect();
  }
  console.log(process.exitCode ? '\nALGO FALHOU (veja acima).' : '\nTUDO OK: a diferença funciona no Asaas de verdade.');
}

main().catch((e) => {
  console.error(`\nFALHOU: ${e?.message ?? e}`);
  process.exitCode = 1;
});
