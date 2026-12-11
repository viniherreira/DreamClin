import { prisma } from '@clinicaiq/db';
import {
  CRM_ELIGIBLE_ROLES,
  CRM_TRIAL_DAYS,
  crmPriceCents,
  crmPriceOf,
  crmStatus,
  seatsCharged,
  subscriptionDescription,
  subscriptionValueCents,
  trialAvailable,
} from './billing';
import type { Modules } from '@/lib/products';
import { periodTotalCents, planForTerm, termOf, type AsaasCycle } from '@/lib/terms';
import { setOpenPeriodTerm } from '@/lib/period-charge';

/**
 * O CRM como adicional pago: ligar (com teste de 14 dias na primeira vez),
 * desligar, dar e tirar acesso por pessoa, e manter o valor da assinatura no
 * Asaas igual ao que as regras de `billing.ts` dizem.
 *
 * Quem chama já conferiu o perfil (`planos` para ligar/desligar, `equipe` para
 * acesso) e que a clínica pode gravar.
 */

type Result = { ok: true } | { ok: false; message: string };

/** O que a cobrança precisa saber de um plano. */
const PLAN_PRICE = {
  name: true,
  monthlyPriceCents: true,
  crmSeatPriceCents: true,
  crmPackagePriceCents: true,
  crmIncludedSeats: true,
  crmOnlyPriceCents: true,
} as const;

type PlanPrice = {
  name: string;
  monthlyPriceCents: number;
  crmSeatPriceCents: number;
  crmPackagePriceCents: number;
  crmIncludedSeats: number;
  crmOnlyPriceCents: number;
};

/**
 * O valor por mês para estes módulos no prazo do plano: a agenda (com ou sem o
 * pacote do CRM) ou só o CRM, já com o desconto do prazo.
 */
function valueFor(plan: PlanPrice, clinicEnabled: boolean, status: ReturnType<typeof crmStatus>, seats: number, months: number) {
  const noPrazo = planForTerm(plan, months);
  return subscriptionValueCents({
    planPriceCents: noPrazo.monthlyPriceCents,
    ...crmPriceOf(noPrazo),
    seats,
    status,
    ...(clinicEnabled ? {} : { crmOnlyPriceCents: noPrazo.crmOnlyPriceCents }),
  });
}

/** O que `syncBillingValue` precisa do Asaas — injetável para teste. */
export interface BillingGateway {
  configured: () => boolean;
  updateValue: (subscriptionId: string, priceCents: number, planName: string, description: string, cycle?: AsaasCycle) => Promise<void>;
}

async function defaultGateway(): Promise<BillingGateway> {
  const asaas = await import('@/lib/asaas');
  return { configured: asaas.isConfigured, updateValue: asaas.updateSubscriptionValue };
}

export type SyncResult =
  | { sent: true; valueCents: number }
  | { sent: false; reason: 'no-subscription' | 'no-asaas' | 'complimentary' | 'never-crm' | 'unchanged' | 'not-configured' };

/**
 * Calcula o valor do período (plano + CRM, vezes os meses do prazo) e, se mudou
 * desde o último envio, atualiza a assinatura no Asaas: é o que a próxima
 * renovação vai cobrar. Idempotente: a rotina diária pode chamar sempre.
 */
export async function syncBillingValue(
  tenantId: string,
  gateway?: BillingGateway,
  now: Date = new Date(),
): Promise<SyncResult> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: {
      id: true,
      clinicEnabled: true,
      crmEnabled: true,
      crmTrialEndsAt: true,
      complimentary: true,
      asaasSubscriptionId: true,
      billedValueCents: true,
      termMonths: true,
      plan: { select: PLAN_PRICE },
    },
  });
  if (!sub) return { sent: false, reason: 'no-subscription' };
  // Cortesia não é cobrada; a rotina de cortesia já encerra a cobrança no Asaas.
  if (sub.complimentary) return { sent: false, reason: 'complimentary' };
  if (!sub.asaasSubscriptionId) return { sent: false, reason: 'no-asaas' };
  // Clínica que nunca ligou o CRM: a cobrança dela é a de sempre e não se
  // mexe — inclusive valores combinados à parte direto no Asaas.
  if (!sub.crmEnabled && sub.crmTrialEndsAt === null && sub.billedValueCents === null) {
    return { sent: false, reason: 'never-crm' };
  }

  const users = await prisma.user.findMany({ where: { tenantId }, select: { active: true, crmSeat: true, role: true } });
  const status = crmStatus(sub, now);
  const seats = seatsCharged(users);
  const months = termOf(sub.termMonths).months;
  const valueCents = periodTotalCents(valueFor(sub.plan, sub.clinicEnabled, status, seats, months), months);
  if (sub.billedValueCents === valueCents) return { sent: false, reason: 'unchanged' };

  const gw = gateway ?? (await defaultGateway());
  if (!gw.configured()) return { sent: false, reason: 'not-configured' };

  // O ciclo vai junto: o prazo guardado é o que a próxima renovação cobra.
  await gw.updateValue(
    sub.asaasSubscriptionId,
    valueCents,
    sub.plan.name,
    subscriptionDescription(sub.plan.name, status, seats, !sub.clinicEnabled, months),
    termOf(sub.termMonths).cycle,
  );
  await prisma.subscription.update({ where: { id: sub.id }, data: { billedValueCents: valueCents } });
  // A fatura aberta foi reajustada lá para o valor (e o prazo) de agora.
  await setOpenPeriodTerm(sub.id, sub.termMonths);
  return { sent: true, valueCents };
}

/** Uma situação hipotética da clínica, para saber quanto ela custaria por mês. */
export interface MonthlyScenario {
  /** O plano (tamanho). Padrão: o atual. */
  plan?: PlanPrice;
  /** Os módulos. Padrão: os atuais. */
  modules?: Modules;
  /** Pessoas a mais no CRM, além de quem já tem acesso. */
  addSeats?: number;
  /** Os meses do período: é deles que sai o desconto. */
  months: number;
}

/**
 * Carrega a assinatura e a equipe uma vez e devolve uma função que diz quanto a
 * clínica custaria por mês em cada situação (outro plano, outro produto, mais
 * gente no CRM). É a base da diferença cobrada no meio do período.
 */
export async function monthlyQuoter(tenantId: string, now: Date = new Date()) {
  const [sub, users] = await Promise.all([
    prisma.subscription.findUnique({
      where: { tenantId },
      select: { clinicEnabled: true, crmEnabled: true, crmTrialEndsAt: true, complimentary: true, plan: { select: PLAN_PRICE } },
    }),
    prisma.user.findMany({ where: { tenantId }, select: { active: true, crmSeat: true, role: true } }),
  ]);
  const seats = seatsCharged(users);
  return (cenario: MonthlyScenario): number => {
    if (!sub) return 0;
    const modules = cenario.modules ?? { clinicEnabled: sub.clinicEnabled, crmEnabled: sub.crmEnabled };
    const status = crmStatus({ ...sub, crmEnabled: modules.crmEnabled }, now);
    return valueFor(cenario.plan ?? sub.plan, modules.clinicEnabled, status, seats + (cenario.addSeats ?? 0), cenario.months);
  };
}

/**
 * Valor e descrição da cobrança para um plano, um produto e um prazo — os
 * atuais, ou os que a clínica está escolhendo (`modules`, `termMonths`). Usado
 * pela troca de plano. `valueCents` é o período inteiro; `monthlyCents`, o
 * valor por mês que ele representa.
 */
export async function billingFor(
  tenantId: string,
  plan: PlanPrice,
  modules?: Modules,
  now: Date = new Date(),
  termMonths?: number,
): Promise<{ valueCents: number; monthlyCents: number; months: number; description: string }> {
  const [sub, users] = await Promise.all([
    prisma.subscription.findUnique({
      where: { tenantId },
      select: { clinicEnabled: true, crmEnabled: true, crmTrialEndsAt: true, complimentary: true, termMonths: true },
    }),
    prisma.user.findMany({ where: { tenantId }, select: { active: true, crmSeat: true, role: true } }),
  ]);
  const alvo = modules ?? { clinicEnabled: sub?.clinicEnabled ?? true, crmEnabled: Boolean(sub?.crmEnabled) };
  const status = crmStatus(sub ? { ...sub, crmEnabled: alvo.crmEnabled } : null, now);
  const seats = seatsCharged(users);
  const months = termOf(termMonths ?? sub?.termMonths).months;
  const monthlyCents = valueFor(plan, alvo.clinicEnabled, status, seats, months);
  return {
    valueCents: periodTotalCents(monthlyCents, months),
    monthlyCents,
    months,
    description: subscriptionDescription(plan.name, status, seats, !alvo.clinicEnabled, months),
  };
}

const isEligible = (role: string) => (CRM_ELIGIBLE_ROLES as readonly string[]).includes(role);

/**
 * Liga o CRM. Na primeira vez (fora da cortesia), começa o teste de 14 dias;
 * depois disso, liga já cobrando. Quem ligou ganha acesso.
 */
export async function turnOnCrm(
  tenantId: string,
  userId: string,
  now: Date = new Date(),
): Promise<{ ok: true; mode: 'trial' | 'paid' | 'complimentary' | 'in-trial' } | { ok: false; message: string }> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: {
      id: true,
      crmEnabled: true,
      crmTrialEndsAt: true,
      complimentary: true,
      status: true,
      trialEndsAt: true,
      asaasSubscriptionId: true,
    },
  });
  if (!sub) return { ok: false, message: 'A clínica ainda não tem um plano. Escolha um plano primeiro.' };

  const modo = turnOnMode(sub, now);
  const noTesteDaClinica = modo === 'in-trial';
  const comTeste = modo === 'trial';
  const quem = await prisma.user.findFirst({ where: { id: userId, tenantId, active: true }, select: { role: true } });

  await prisma.$transaction([
    prisma.subscription.update({
      where: { id: sub.id },
      data: {
        crmEnabled: true,
        ...(comTeste ? { crmTrialEndsAt: new Date(now.getTime() + CRM_TRIAL_DAYS * 86_400_000) } : {}),
      },
    }),
    ...(quem && isEligible(quem.role)
      ? [prisma.user.updateMany({ where: { id: userId, tenantId }, data: { crmSeat: true } })]
      : []),
    prisma.auditLog.create({
      data: {
        tenantId,
        userId,
        action: comTeste ? 'CRM_TRIAL_STARTED' : 'CRM_ENABLED',
        entity: 'Subscription',
        entityId: sub.id,
      },
    }),
  ]);
  return { ok: true, mode: modo };
}

type TurnOnMode = 'trial' | 'paid' | 'complimentary' | 'in-trial';

function turnOnMode(
  sub: { complimentary: boolean; status: string; trialEndsAt: Date | null; asaasSubscriptionId: string | null; crmTrialEndsAt: Date | null },
  now: Date,
): TurnOnMode {
  if (sub.complimentary) return 'complimentary';
  // Ainda no teste grátis da clínica, sem assinar: o CRM entra nele (o plano
  // vira o Completo) e os 14 dias do CRM ficam guardados para depois.
  const noTesteDaClinica =
    sub.status === 'TRIALING' && Boolean(sub.trialEndsAt && sub.trialEndsAt > now) && !sub.asaasSubscriptionId;
  if (noTesteDaClinica) return 'in-trial';
  return trialAvailable(sub) ? 'trial' : 'paid';
}

/**
 * Como o CRM ligaria agora: no teste de 14 dias, já pagando, na cortesia ou
 * dentro do teste grátis da clínica. Só o "já pagando" pode ter diferença a
 * cobrar antes de ligar.
 */
export async function crmTurnOnMode(tenantId: string, now: Date = new Date()): Promise<TurnOnMode | null> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { complimentary: true, status: true, trialEndsAt: true, asaasSubscriptionId: true, crmTrialEndsAt: true },
  });
  return sub ? turnOnMode(sub, now) : null;
}

/** Desliga o CRM: sai da cobrança, os dados ficam guardados para religar. */
export async function turnOffCrm(tenantId: string, userId: string | null): Promise<Result> {
  const sub = await prisma.subscription.findUnique({ where: { tenantId }, select: { id: true, crmEnabled: true } });
  if (!sub) return { ok: false, message: 'Assinatura não encontrada.' };
  if (!sub.crmEnabled) return { ok: true };
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: sub.id }, data: { crmEnabled: false } }),
    prisma.auditLog.create({ data: { tenantId, userId, action: 'CRM_DISABLED', entity: 'Subscription', entityId: sub.id } }),
  ]);
  return { ok: true };
}

/**
 * Dá ou tira o acesso ao CRM de uma pessoa da equipe. Enquanto o CRM estiver
 * ligado, sobra pelo menos uma pessoa com acesso — senão ninguém consegue nem
 * desligar pelo CRM, e a clínica paga por um CRM que ninguém abre.
 */
export async function setCrmSeat(tenantId: string, actorId: string, targetUserId: string, on: boolean): Promise<Result> {
  const alvo = await prisma.user.findFirst({
    where: { id: targetUserId, tenantId, active: true },
    select: { id: true, role: true, crmSeat: true, name: true },
  });
  if (!alvo) return { ok: false, message: 'Pessoa não encontrada na equipe.' };
  if (on && !isEligible(alvo.role)) {
    return { ok: false, message: 'Esse perfil não tem acesso ao CRM.' };
  }
  if (alvo.crmSeat === on) return { ok: true };

  if (!on) {
    const sub = await prisma.subscription.findUnique({ where: { tenantId }, select: { crmEnabled: true } });
    const outros = await prisma.user.count({
      where: { tenantId, active: true, crmSeat: true, id: { not: targetUserId }, role: { in: [...CRM_ELIGIBLE_ROLES] } },
    });
    if (sub?.crmEnabled && outros === 0) {
      return { ok: false, message: 'Pelo menos uma pessoa precisa ter acesso ao CRM. Para parar de pagar, desligue o CRM no Plano.' };
    }
  }

  await prisma.$transaction([
    prisma.user.update({ where: { id: alvo.id }, data: { crmSeat: on } }),
    prisma.auditLog.create({
      data: {
        tenantId,
        userId: actorId,
        action: on ? 'CRM_SEAT_GRANTED' : 'CRM_SEAT_REVOKED',
        entity: 'User',
        entityId: alvo.id,
      },
    }),
  ]);
  return { ok: true };
}

/** Situação do CRM para as telas de Plano e Equipe. */
export async function loadCrmAddon(tenantId: string, now: Date = new Date()) {
  const [sub, users] = await Promise.all([
    prisma.subscription.findUnique({
      where: { tenantId },
      select: {
        crmEnabled: true,
        crmTrialEndsAt: true,
        complimentary: true,
        termMonths: true,
        plan: { select: PLAN_PRICE },
      },
    }),
    prisma.user.findMany({ where: { tenantId }, select: { active: true, crmSeat: true, role: true } }),
  ]);
  const status = crmStatus(sub, now);
  const seats = seatsCharged(users);
  // Os valores por mês já no prazo da clínica: é o que ela de fato paga.
  const months = termOf(sub?.termMonths).months;
  const plano = sub ? planForTerm(sub.plan, months) : null;
  const preco = plano ? crmPriceOf(plano) : { packagePriceCents: 0, includedSeats: 0, seatPriceCents: 3900 };
  return {
    status,
    seats,
    ...preco,
    trialAvailable: !sub?.complimentary && trialAvailable(sub),
    trialEndsAt: sub?.crmTrialEndsAt?.toISOString() ?? null,
    planName: sub?.plan.name ?? null,
    planPriceCents: plano?.monthlyPriceCents ?? 0,
    /** O prazo do plano, em meses: os valores acima são por mês, cobrados por período. */
    termMonths: months,
    /** O que a parte do CRM custará (ou custa) por mês com as pessoas de hoje. */
    crmMonthlyCents: crmPriceCents(preco, seats),
  };
}
