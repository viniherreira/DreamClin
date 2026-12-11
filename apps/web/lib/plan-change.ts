import { prisma, type Prisma } from '@clinicaiq/db';
import { monthlyQuoter, syncBillingValue, turnOffCrm, type BillingGateway } from '@/crm/addon';
import { CRM_ELIGIBLE_ROLES, crmStatus } from '@/crm/billing';
import { chargeStatusFromEvent, nextChargeStatus } from './asaas-events';
import { modulesOf, parseProduct, parseTier, PRODUCT_INFO, type Product, type Tier } from './products';
import { DIFFERENCE_DUE_DAYS, chargeable, daysLeft, differenceCents, runningPeriod, type RunningPeriod } from './proration';
import { GRACE_DAYS } from './subscription';
import { parseTerm, type TermMonths } from './terms';

/**
 * Mudanças no meio de um período já pago.
 *
 * O plano é pago por período (3, 6 ou 12 meses). Quem sobe de plano, liga o CRM
 * ou põe mais gente nele antes do fim do período paga só a diferença,
 * proporcional ao tempo que falta, numa cobrança avulsa. A mudança só vale
 * quando essa cobrança é paga: até lá, nada muda na clínica.
 *
 * Sem período pago em curso (teste grátis, cortesia, período vencido) ou quando
 * o valor novo não passa do que já está pago, não há diferença: quem chamou
 * aplica a mudança na hora, como sempre foi.
 */

const DAY_MS = 86_400_000;

/** O que uma cobrança de diferença libera quando for paga. */
export type PlanChange =
  /** Subir de plano ou de produto (e, junto, o prazo da próxima renovação). */
  | { type: 'plan'; tier: Tier; product: Product; months: TermMonths; userId: string }
  /** Dar acesso ao CRM a mais gente do que o plano já cobre. */
  | { type: 'seats'; userIds: string[]; actorId: string }
  /** Ligar o CRM (para quem já usou o teste de 14 dias). */
  | { type: 'crm'; userId: string }
  /** O CRM depois do teste grátis: o período pago não o incluía. */
  | { type: 'coverage' };

/**
 * O que fica guardado na cobrança: a mudança, o valor por mês que ela passa a
 * cobrir, o nome dela e o fim do período cotado (ausente nas cobranças antigas).
 */
type Stored = PlanChange & { monthlyCents: number; label: string; periodEnd?: string };

export interface PendingDifference {
  id: string;
  type: PlanChange['type'];
  /** "Completo Profissional", "acesso ao CRM para Ana"… */
  label: string;
  amountCents: number;
  status: string;
  dueDate: string;
  invoiceUrl: string | null;
  pixPayload: string | null;
  /** Pessoas esperando o acesso ao CRM, quando a mudança é essa. */
  userIds: string[];
}

export type ChangeRequest =
  /** Nada a cobrar: quem chamou aplica a mudança na hora. */
  | { status: 'free' }
  /** A cobrança da diferença está aberta: a mudança vale quando ela for paga. */
  | { status: 'pending'; charge: PendingDifference }
  /** Não deu para pedir: outra mudança aguardando, ou cobrança sem configurar. */
  | { status: 'blocked'; message: string };

/** O que esta parte precisa do Asaas. Injetável para teste. */
export interface ChangeGateway extends BillingGateway {
  createPayment: (input: {
    customerId: string;
    tenantId: string;
    valueCents: number;
    dueDate: Date;
    description: string;
  }) => Promise<{ id: string; invoiceUrl?: string; bankSlipUrl?: string }>;
  getPayment: (id: string) => Promise<{ status: string; value: number; deleted?: boolean; paymentDate?: string; invoiceUrl?: string; bankSlipUrl?: string }>;
  deletePayment: (id: string) => Promise<void>;
  getPixCode: (id: string) => Promise<string | null>;
}

async function defaultGateway(): Promise<ChangeGateway> {
  const asaas = await import('./asaas');
  return {
    configured: asaas.isConfigured,
    updateValue: asaas.updateSubscriptionValue,
    createPayment: asaas.createPayment,
    getPayment: asaas.getPayment,
    deletePayment: asaas.deletePayment,
    getPixCode: asaas.getPixCode,
  };
}

const OPEN = { kind: 'DIFFERENCE', appliedAt: null, status: { in: ['PENDING', 'OVERDUE'] } } satisfies Prisma.ChargeWhereInput;

/** O fim do período é um dia "de parede", guardado à meia-noite UTC: no fuso do Brasil apareceria um dia antes. */
const dataBR = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(d);

const PLAN_PRICE = {
  name: true,
  monthlyPriceCents: true,
  crmSeatPriceCents: true,
  crmPackagePriceCents: true,
  crmIncludedSeats: true,
  crmOnlyPriceCents: true,
} as const;

function readStored(value: unknown): Stored | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const base = {
    monthlyCents: typeof v.monthlyCents === 'number' ? v.monthlyCents : 0,
    label: typeof v.label === 'string' ? v.label : 'Mudança no plano',
    ...(typeof v.periodEnd === 'string' ? { periodEnd: v.periodEnd } : {}),
  };
  if (v.type === 'plan') {
    const tier = parseTier(v.tier);
    const product = parseProduct(v.product);
    const months = parseTerm(v.months);
    if (!tier || !product || !months || typeof v.userId !== 'string') return null;
    return { type: 'plan', tier, product, months, userId: v.userId, ...base };
  }
  if (v.type === 'seats') {
    const userIds = Array.isArray(v.userIds) ? v.userIds.filter((x): x is string => typeof x === 'string') : [];
    if (!userIds.length || typeof v.actorId !== 'string') return null;
    return { type: 'seats', userIds, actorId: v.actorId, ...base };
  }
  if (v.type === 'crm') return typeof v.userId === 'string' ? { type: 'crm', userId: v.userId, ...base } : null;
  if (v.type === 'coverage') return { type: 'coverage', ...base };
  return null;
}

function toPending(c: {
  id: string;
  amountCents: number;
  status: string;
  dueDate: Date;
  invoiceUrl: string | null;
  pixPayload: string | null;
  change: unknown;
}): PendingDifference {
  const s = readStored(c.change);
  return {
    id: c.id,
    type: s?.type ?? 'coverage',
    label: s?.label ?? 'Mudança no plano',
    amountCents: c.amountCents,
    status: c.status,
    dueDate: c.dueDate.toISOString(),
    invoiceUrl: c.invoiceUrl,
    pixPayload: c.pixPayload,
    userIds: s?.type === 'seats' ? s.userIds : [],
  };
}

/** A mudança que está aguardando pagamento, se houver. */
export async function pendingDifference(tenantId: string): Promise<PendingDifference | null> {
  const c = await prisma.charge.findFirst({ where: { tenantId, ...OPEN }, orderBy: { createdAt: 'desc' } });
  return c ? toPending(c) : null;
}

const mesmaMudanca = (a: PlanChange, b: PlanChange): boolean => {
  if (a.type === 'plan' && b.type === 'plan') return a.tier === b.tier && a.product === b.product && a.months === b.months;
  if (a.type === 'seats' && b.type === 'seats') return a.userIds.length === b.userIds.length && a.userIds.every((id) => b.userIds.includes(id));
  return a.type === b.type;
};

export interface Quote {
  period: RunningPeriod;
  /** O valor por mês depois da mudança, no desconto do período em curso. */
  monthlyCents: number;
  /** A diferença a pagar agora. Zero quando não há o que cobrar. */
  cents: number;
  daysLeft: number;
  label: string;
}

/**
 * Quanto a mudança custa agora. Null quando não há período pago em curso: aí
 * não existe diferença, só o valor da próxima cobrança.
 */
export async function quoteChange(tenantId: string, change: PlanChange, now: Date = new Date()): Promise<Quote | null> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, paidMonthlyCents: true, complimentary: true },
  });
  const period = runningPeriod(sub, now);
  if (!period) return null;

  const quote = await monthlyQuoter(tenantId, now);
  let monthlyCents: number;
  let label: string;

  if (change.type === 'plan') {
    const plan = await prisma.plan.findUnique({ where: { tier: change.tier }, select: PLAN_PRICE });
    if (!plan) return null;
    monthlyCents = quote({ plan, modules: modulesOf(change.product), months: period.months });
    label = `${PRODUCT_INFO[change.product].name} ${plan.name}`;
  } else if (change.type === 'seats') {
    const pessoas = await prisma.user.findMany({
      where: { tenantId, id: { in: change.userIds }, active: true, role: { in: [...CRM_ELIGIBLE_ROLES] } },
      select: { name: true, crmSeat: true },
      orderBy: { name: 'asc' },
    });
    monthlyCents = quote({ addSeats: pessoas.filter((p) => !p.crmSeat).length, months: period.months });
    label = `acesso ao CRM para ${pessoas.map((p) => p.name).join(', ')}`;
  } else if (change.type === 'crm') {
    const eu = await prisma.user.findFirst({ where: { id: change.userId, tenantId, active: true }, select: { crmSeat: true, role: true } });
    const ganhaAcesso = Boolean(eu && !eu.crmSeat && (CRM_ELIGIBLE_ROLES as readonly string[]).includes(eu.role));
    monthlyCents = quote({ modules: { clinicEnabled: true, crmEnabled: true }, addSeats: ganhaAcesso ? 1 : 0, months: period.months });
    label = 'CRM';
  } else {
    monthlyCents = quote({ months: period.months });
    label = 'CRM, depois do teste grátis';
  }

  return { period, monthlyCents, cents: differenceCents(period, monthlyCents, now), daysLeft: daysLeft(period, now), label };
}

/**
 * A diferença de cada plano e produto, para a tela dizer o valor antes de a
 * clínica confirmar. Chave: `TIER:PRODUTO`. Vazio sem período pago em curso.
 */
export async function planDifferences(tenantId: string, now: Date = new Date()): Promise<{ daysLeft: number; periodEnd: string; byPlan: Record<string, number> } | null> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, paidMonthlyCents: true, complimentary: true },
  });
  const period = runningPeriod(sub, now);
  if (!period) return null;
  const [quote, plans] = await Promise.all([
    monthlyQuoter(tenantId, now),
    prisma.plan.findMany({ where: { active: true }, select: { tier: true, ...PLAN_PRICE } }),
  ]);
  const byPlan: Record<string, number> = {};
  for (const plan of plans) {
    for (const product of ['COMPLETO', 'AGENDA', 'CRM'] as const) {
      const cents = differenceCents(period, quote({ plan, modules: modulesOf(product), months: period.months }), now);
      byPlan[`${plan.tier}:${product}`] = chargeable(cents) ? cents : 0;
    }
  }
  return { daysLeft: daysLeft(period, now), periodEnd: period.end.toISOString(), byPlan };
}

/**
 * Mais uma pessoa no CRM cabe no que o período em curso já pagou? Quem entra na
 * equipe por convite só ganha o acesso sozinho quando cabe; senão, o acesso é
 * dado na tela de Equipe, com a diferença.
 */
export async function extraSeatCovered(tenantId: string, now: Date = new Date()): Promise<boolean> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, paidMonthlyCents: true, complimentary: true },
  });
  const period = runningPeriod(sub, now);
  if (!period) return true;
  const quote = await monthlyQuoter(tenantId, now);
  return !chargeable(differenceCents(period, quote({ addSeats: 1, months: period.months }), now));
}

async function dropCharge(chargeId: string, asaasChargeId: string | null, gw: ChangeGateway) {
  if (asaasChargeId && gw.configured()) await gw.deletePayment(asaasChargeId);
  await prisma.charge.update({ where: { id: chargeId }, data: { status: 'CANCELLED' } });
}

/**
 * Pede uma mudança. Se há diferença a pagar, abre a cobrança avulsa e devolve
 * `pending`: a mudança só vale depois do pagamento. Se não há, devolve `free`
 * e quem chamou aplica na hora.
 *
 * Só uma mudança aguarda pagamento por vez. Pedir a mesma de novo devolve a
 * cobrança que já existe; pedir acesso ao CRM para mais uma pessoa junta tudo
 * numa cobrança só; o resto pede que a clínica pague ou desista da anterior.
 */
export async function requestChange(
  tenantId: string,
  pedido: PlanChange,
  gateway?: ChangeGateway,
  now: Date = new Date(),
): Promise<ChangeRequest> {
  return requestChangeOnce(tenantId, pedido, gateway, now, 0);
}

/** Vencimento da diferença: em poucos dias, e no máximo na véspera do fim do período. */
export function differenceDueDate(now: Date, periodEnd: Date): Date {
  const limite = new Date(now.getTime() + DIFFERENCE_DUE_DAYS * DAY_MS);
  const vespera = new Date(periodEnd.getTime() - DAY_MS);
  const due = limite < vespera ? limite : vespera;
  // Período acabando hoje: vence hoje (o Asaas não aceita vencimento no passado).
  return due < now ? now : due;
}

async function requestChangeOnce(
  tenantId: string,
  pedido: PlanChange,
  gateway: ChangeGateway | undefined,
  now: Date,
  tentativa: number,
): Promise<ChangeRequest> {
  const aberta = await prisma.charge.findFirst({ where: { tenantId, ...OPEN }, orderBy: { createdAt: 'desc' } });
  const anterior = aberta ? readStored(aberta.change) : null;

  let change = pedido;
  let substitui = false;
  if (aberta && anterior) {
    if (mesmaMudanca(anterior, pedido)) return { status: 'pending', charge: toPending(aberta) };
    if (anterior.type === 'seats' && pedido.type === 'seats') {
      change = { ...pedido, userIds: [...new Set([...anterior.userIds, ...pedido.userIds])] };
      substitui = true;
    } else if (anterior.type === 'coverage') {
      // A mudança nova já cobre o CRM depois do teste: uma cobrança só.
      substitui = true;
    } else if (pedido.type === 'coverage') {
      return { status: 'blocked', message: 'Já existe uma mudança aguardando pagamento.' };
    } else {
      return {
        status: 'blocked',
        message: `Já existe uma mudança aguardando pagamento (${anterior.label}). Pague ou desista dela em Configurações › Plano antes de pedir outra.`,
      };
    }
  }

  const cotacao = await quoteChange(tenantId, change, now);
  if (!cotacao || !chargeable(cotacao.cents)) return { status: 'free' };

  const gw = gateway ?? (await defaultGateway());
  const sub = await prisma.subscription.findUnique({ where: { tenantId }, select: { id: true, asaasCustomerId: true } });
  if (!sub?.asaasCustomerId || !gw.configured()) {
    return { status: 'blocked', message: 'Cobrança ainda não configurada. Fale com o suporte.' };
  }

  // Vence em poucos dias, e nunca no fim do período ou depois: passado o fim,
  // a renovação já cobre tudo e a diferença deixa de fazer sentido.
  const dueDate = differenceDueDate(now, cotacao.period.end);
  // O fim do período cotado vai junto: paga depois de uma renovação, a
  // diferença não vale para o período novo.
  const stored: Stored = { ...change, monthlyCents: cotacao.monthlyCents, label: cotacao.label, periodEnd: cotacao.period.end.toISOString() };

  // Reserva a cobrança antes de falar com o Asaas. A trava por clínica (só na
  // conferência e na reserva) faz um clique duplo esperar e achar a cobrança
  // do primeiro, em vez de abrir uma segunda.
  const reserva = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`plan-change:${tenantId}`}))`;
    const ultima = await tx.charge.findFirst({ where: { tenantId, ...OPEN }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if ((ultima?.id ?? null) !== (aberta?.id ?? null)) return null;
    return tx.charge.create({
      data: {
        tenantId,
        subscriptionId: sub.id,
        kind: 'DIFFERENCE',
        change: stored as unknown as Prisma.InputJsonValue,
        amountCents: cotacao.cents,
        status: 'PENDING',
        dueDate,
      },
    });
  });
  if (!reserva) {
    // Outro pedido abriu (ou trocou) a cobrança enquanto este era calculado:
    // confere de novo contra ela.
    if (tentativa >= 2) return { status: 'blocked', message: 'Já existe uma mudança aguardando pagamento. Atualize a página.' };
    return requestChangeOnce(tenantId, pedido, gateway, now, tentativa + 1);
  }

  let payment: Awaited<ReturnType<ChangeGateway['createPayment']>>;
  try {
    if (aberta && substitui) await dropCharge(aberta.id, aberta.asaasChargeId, gw);
    payment = await gw.createPayment({
      customerId: sub.asaasCustomerId,
      tenantId,
      valueCents: cotacao.cents,
      dueDate,
      description: `DreamClin: ${cotacao.label}, diferença até ${dataBR(cotacao.period.end)}`,
    });
  } catch (e) {
    // Nada foi criado no Asaas: a reserva sai.
    await prisma.charge.delete({ where: { id: reserva.id } }).catch(() => undefined);
    throw e;
  }
  const pixPayload = await gw.getPixCode(payment.id).catch(() => null);

  const actor = change.type === 'plan' || change.type === 'crm' ? change.userId : change.type === 'seats' ? change.actorId : null;
  const [ligada] = await prisma.$transaction([
    prisma.charge.updateMany({
      where: { id: reserva.id, status: 'PENDING' },
      data: { asaasChargeId: payment.id, invoiceUrl: payment.invoiceUrl ?? null, bankSlipUrl: payment.bankSlipUrl ?? null, pixPayload },
    }),
    prisma.auditLog.create({
      data: { tenantId, userId: actor, action: `PLAN_DIFFERENCE_REQUESTED_${change.type.toUpperCase()}`, entity: 'Subscription', entityId: sub.id },
    }),
  ]);
  if (ligada.count === 0) {
    // A reserva foi substituída enquanto o Asaas respondia: esta cobrança não vale.
    await gw.deletePayment(payment.id).catch((e) =>
      console.error('[plano] cobrança da diferença sobrando no Asaas', payment.id, e instanceof Error ? e.message : e),
    );
    const atual = await pendingDifference(tenantId);
    return atual ? { status: 'pending', charge: atual } : { status: 'blocked', message: 'Já existe uma mudança aguardando pagamento. Atualize a página.' };
  }
  const charge = await prisma.charge.findUniqueOrThrow({ where: { id: reserva.id } });
  return { status: 'pending', charge: toPending(charge) };
}

/**
 * Liga os módulos do produto escolhido. Com o CRM, quem escolheu ganha acesso a
 * ele se ninguém tiver, senão a clínica pagaria por um CRM que ninguém abre.
 * Sem o CRM, os leads ficam guardados para quando religar.
 */
export async function applyProduct(tenantId: string, userId: string, product: Product, gateway?: ChangeGateway) {
  const m = modulesOf(product);
  const sub = await prisma.subscription.findUnique({ where: { tenantId }, select: { id: true, clinicEnabled: true, crmEnabled: true } });
  if (!sub) return;
  if (sub.clinicEnabled === m.clinicEnabled && sub.crmEnabled === m.crmEnabled) return;
  const [comAcesso, eu] = await Promise.all([
    prisma.user.count({ where: { tenantId, active: true, crmSeat: true } }),
    prisma.user.findFirst({ where: { id: userId, tenantId }, select: { crmSeat: true, role: true } }),
  ]);
  // Só com o CRM, quem trocou precisa entrar nele: fora do CRM sobram só as Configurações.
  const darAcesso = m.crmEnabled && !eu?.crmSeat && (comAcesso === 0 || !m.clinicEnabled);
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: sub.id }, data: m }),
    ...(darAcesso && eu && (CRM_ELIGIBLE_ROLES as readonly string[]).includes(eu.role)
      ? [prisma.user.updateMany({ where: { id: userId, tenantId }, data: { crmSeat: true } })]
      : []),
    prisma.auditLog.create({
      data: { tenantId, userId, action: `PRODUCT_CHANGED_${product}`, entity: 'Subscription', entityId: sub.id },
    }),
  ]);
  // CRM desligado pela troca de plano: a cobrança do CRM depois do teste (e as
  // de acesso ao CRM) deixam de fazer sentido.
  if (sub.crmEnabled && !m.crmEnabled) {
    await dropCrmDifferences(tenantId, gateway).catch((e) =>
      console.error('[plano] cobrança do CRM não removida', tenantId, e instanceof Error ? e.message : e),
    );
  }
}

async function apply(tenantId: string, subscriptionId: string, s: Stored, gw: ChangeGateway, now: Date) {
  if (s.type === 'plan') {
    await prisma.subscription.update({ where: { id: subscriptionId }, data: { tier: s.tier, termMonths: s.months } });
    await applyProduct(tenantId, s.userId, s.product, gw);
  } else if (s.type === 'seats') {
    const pessoas = await prisma.user.findMany({
      where: { tenantId, id: { in: s.userIds }, active: true, crmSeat: false, role: { in: [...CRM_ELIGIBLE_ROLES] } },
      select: { id: true },
    });
    await prisma.$transaction([
      prisma.user.updateMany({ where: { tenantId, id: { in: pessoas.map((p) => p.id) } }, data: { crmSeat: true } }),
      ...pessoas.map((p) =>
        prisma.auditLog.create({ data: { tenantId, userId: s.actorId, action: 'CRM_SEAT_GRANTED', entity: 'User', entityId: p.id } }),
      ),
    ]);
  } else if (s.type === 'crm') {
    const eu = await prisma.user.findFirst({ where: { id: s.userId, tenantId, active: true }, select: { role: true } });
    await prisma.$transaction([
      prisma.subscription.update({ where: { id: subscriptionId }, data: { crmEnabled: true } }),
      ...(eu && (CRM_ELIGIBLE_ROLES as readonly string[]).includes(eu.role)
        ? [prisma.user.updateMany({ where: { id: s.userId, tenantId }, data: { crmSeat: true } })]
        : []),
      prisma.auditLog.create({ data: { tenantId, userId: s.userId, action: 'CRM_ENABLED', entity: 'Subscription', entityId: subscriptionId } }),
    ]);
  }

  // O período em curso passa a cobrir o valor novo. Nunca desce: o que já foi
  // pago continua valendo até o fim.
  const atual = await prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { paidMonthlyCents: true, currentPeriodEnd: true } });
  const mesmoPeriodo = !s.periodEnd || !atual || atual.currentPeriodEnd.getTime() === Date.parse(s.periodEnd);
  if (mesmoPeriodo) {
    await prisma.subscription.update({
      where: { id: subscriptionId },
      data: { paidMonthlyCents: Math.max(atual?.paidMonthlyCents ?? 0, s.monthlyCents) },
    });
  } else {
    // Paga depois da renovação: a diferença era do período que acabou. A
    // mudança vale, mas o período novo continua com o valor que pagou; a
    // próxima mudança calcula a diferença contra ele.
    console.warn('[plano] diferença paga depois da renovação; valor pago do período novo mantido', subscriptionId);
    await prisma.auditLog.create({
      data: { tenantId, action: 'PLAN_DIFFERENCE_AFTER_RENEWAL', entity: 'Subscription', entityId: subscriptionId, metadata: { periodoCotado: s.periodEnd } },
    });
  }

  // A próxima renovação já sai no valor (e no prazo) novos. Se o Asaas falhar,
  // a mudança vale e a rotina diária acerta o valor depois.
  await syncBillingValue(tenantId, gw, now).catch((e) =>
    console.error('[plano] valor da assinatura não sincronizado', tenantId, e instanceof Error ? e.message : e),
  );
}

/**
 * Aplica a mudança de uma cobrança de diferença que foi paga. Uma vez só: um
 * pagamento avisado duas vezes (webhook e tela) não aplica duas vezes.
 */
export async function applyPaidDifference(chargeId: string, gateway?: ChangeGateway, now: Date = new Date()): Promise<boolean> {
  const tomou = await prisma.charge.updateMany({ where: { id: chargeId, kind: 'DIFFERENCE', appliedAt: null }, data: { appliedAt: now } });
  if (tomou.count === 0) return false;
  try {
    const charge = await prisma.charge.findUniqueOrThrow({ where: { id: chargeId }, select: { tenantId: true, subscriptionId: true, change: true } });
    const s = readStored(charge.change);
    if (!s) throw new Error('Cobrança de diferença sem a mudança guardada.');
    await apply(charge.tenantId, charge.subscriptionId, s, gateway ?? (await defaultGateway()), now);
    await prisma.auditLog.create({
      data: { tenantId: charge.tenantId, action: `PLAN_DIFFERENCE_APPLIED_${s.type.toUpperCase()}`, entity: 'Charge', entityId: chargeId },
    });
    return true;
  } catch (e) {
    // Devolve a vez: o Asaas avisa de novo e a mudança é aplicada na próxima.
    await prisma.charge.update({ where: { id: chargeId }, data: { appliedAt: null } });
    throw e;
  }
}

/**
 * Confere no Asaas as cobranças de diferença abertas da clínica e aplica as que
 * foram pagas. É o que faz a tela mostrar a mudança logo depois do PIX, sem
 * depender de o aviso do Asaas já ter chegado.
 */
export async function refreshDifferences(tenantId: string, gateway?: ChangeGateway, now: Date = new Date()): Promise<void> {
  // As abertas e as pagas que ainda não foram aplicadas (o aviso do Asaas
  // chegou, mas aplicar deu erro): esta é a nova tentativa.
  const abertas = await prisma.charge.findMany({
    where: { tenantId, kind: 'DIFFERENCE', appliedAt: null, status: { in: ['PENDING', 'OVERDUE', 'PAID'] }, asaasChargeId: { not: null } },
  });
  if (!abertas.length) return;
  const gw = gateway ?? (await defaultGateway());
  if (!gw.configured()) return;
  for (const c of abertas) {
    const p = await gw.getPayment(c.asaasChargeId!);
    const status = nextChargeStatus(c.status, chargeStatusFromEvent(undefined, p));
    const paidAt = p.paymentDate ? new Date(p.paymentDate) : status === 'PAID' ? (c.paidAt ?? now) : null;
    if (status !== c.status || (paidAt && !c.paidAt)) {
      await prisma.charge.update({
        where: { id: c.id },
        data: { status, paidAt, invoiceUrl: p.invoiceUrl ?? undefined, bankSlipUrl: p.bankSlipUrl ?? undefined },
      });
    }
    if (status === 'PAID' && Math.round((p.value ?? 0) * 100) >= c.amountCents) {
      // Uma cobrança com problema não impede as outras de serem aplicadas.
      await applyPaidDifference(c.id, gw, now).catch((e) =>
        console.error('[plano] diferença paga, mudança não aplicada', c.id, e instanceof Error ? e.message : e),
      );
    }
  }
}

/** A clínica desiste da mudança: a cobrança é removida e nada muda. */
export async function cancelDifference(
  tenantId: string,
  chargeId: string,
  actorId: string,
  gateway?: ChangeGateway,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const c = await prisma.charge.findFirst({ where: { id: chargeId, tenantId, ...OPEN } });
  if (!c) return { ok: false, message: 'Essa cobrança não está mais aberta.' };
  const s = readStored(c.change);
  if (s?.type === 'coverage') {
    return { ok: false, message: 'Essa cobrança é do CRM depois do teste grátis. Para não pagar, desligue o CRM.' };
  }
  const gw = gateway ?? (await defaultGateway());
  try {
    await dropCharge(c.id, c.asaasChargeId, gw);
  } catch (e) {
    console.error('[plano] Asaas recusou remover a cobrança da diferença', c.id, e instanceof Error ? e.message : e);
    return { ok: false, message: 'Não foi possível remover a cobrança agora. Tente de novo em alguns minutos. Nada foi alterado.' };
  }
  await prisma.auditLog.create({ data: { tenantId, userId: actorId, action: 'PLAN_DIFFERENCE_CANCELLED', entity: 'Charge', entityId: c.id } });
  return { ok: true };
}

/** Com o CRM desligado, cobranças de diferença do CRM deixam de fazer sentido. */
export async function dropCrmDifferences(tenantId: string, gateway?: ChangeGateway): Promise<void> {
  const abertas = await prisma.charge.findMany({ where: { tenantId, ...OPEN } });
  const doCrm = abertas.filter((c) => {
    const s = readStored(c.change);
    return s && s.type !== 'plan';
  });
  if (!doCrm.length) return;
  const gw = gateway ?? (await defaultGateway());
  for (const c of doCrm) await dropCharge(c.id, c.asaasChargeId, gw);
}

/**
 * Rotina diária da clínica:
 *
 * 1. O teste grátis do CRM acabou no meio de um período que não o incluía:
 *    abre a cobrança da diferença.
 * 2. Cobrança de diferença sem pagamento depois da tolerância, ou com o período
 *    já encerrado: é removida. Se era a do CRM depois do teste, o CRM é
 *    desligado (os leads ficam guardados para quando religar).
 */
export async function reconcileDifferences(tenantId: string, gateway?: ChangeGateway, now: Date = new Date()): Promise<void> {
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: {
      id: true,
      status: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      paidMonthlyCents: true,
      complimentary: true,
      clinicEnabled: true,
      crmEnabled: true,
      crmTrialEndsAt: true,
    },
  });
  if (!sub) return;
  const period = runningPeriod(sub, now);
  const abertas = await prisma.charge.findMany({ where: { tenantId, ...OPEN } });
  if (!period && !abertas.length) return;

  const gw = gateway ?? (await defaultGateway());
  if (!gw.configured()) return;
  await refreshDifferences(tenantId, gw, now);

  for (const c of await prisma.charge.findMany({ where: { tenantId, ...OPEN } })) {
    const venceu = now.getTime() > c.dueDate.getTime() + GRACE_DAYS * DAY_MS;
    if (period && !venceu) continue;
    await dropCharge(c.id, c.asaasChargeId, gw);
    // Sem período em curso a renovação já cobra o CRM: não há o que desligar.
    if (period && readStored(c.change)?.type === 'coverage' && sub.clinicEnabled && sub.crmEnabled) {
      await turnOffCrm(tenantId, null);
      await prisma.auditLog.create({ data: { tenantId, action: 'CRM_DISABLED_UNPAID', entity: 'Subscription', entityId: sub.id } });
      await syncBillingValue(tenantId, gw, now).catch(() => undefined);
      return;
    }
  }

  // O teste do CRM terminou dentro deste período, e o que foi pago não o cobre.
  const testeAcabouNoPeriodo =
    period !== null &&
    sub.clinicEnabled &&
    crmStatus(sub, now) === 'paid' &&
    sub.crmTrialEndsAt !== null &&
    sub.crmTrialEndsAt.getTime() > period.start.getTime();
  if (testeAcabouNoPeriodo) await requestChange(tenantId, { type: 'coverage' }, gw, now);
}
