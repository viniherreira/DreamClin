import 'server-only';

import { getTenantClient, prisma } from '@clinicaiq/db';
import { debtBlockEnabled } from '@/lib/feature-flags';
import { bookingNeed, debtBadge, hasDebtRules, pendenciesOf, stopsOnline, strongestLevel, type BookingNeed, type DebtBadge, type DebtBlockRules, type DebtFacts } from '@/lib/financeiro/debt-block';
import { dateToDay, daysBetween, type Day } from '@/lib/financeiro/dates';
import { toCents } from '@/lib/financeiro/money';
import { readFinanceSettings } from '@/lib/financeiro/settings';
import { DOC_KINDS } from '@/lib/doc-template';
import { clinicToday } from '@/lib/tz';
import { planHasFeature } from './flag';
import type { FinContext } from './guard';
import { legacyPending } from './quotes';
import type { Tx } from './titles';

/**
 * Bloqueio por pendência: lê o que o paciente deve e o que falta assinar, e
 * responde à recepção e ao agendamento online. As regras ficam em
 * `lib/financeiro/debt-block.ts`; sem nenhuma ligada, nada é consultado.
 */

/** A função precisa da chave e do Financeiro completo. */
export async function debtBlockOn(tenantId: string): Promise<boolean> {
  return (await planHasFeature(tenantId, 'BLOQUEIO_PENDENCIA')) && (await debtBlockEnabled(tenantId));
}

/** Documento do prontuário (atestado, receita, laudo) não serve de regra: a recepção não pode saber dele. */
const TIPOS_DE_REGRA = DOC_KINDS.filter((k) => !k.clinical).map((k) => k.value);

/** Contas em aberto do paciente, da mais antiga para a mais nova. */
export function openTitles(tenantId: string, patientId: string) {
  return getTenantClient(tenantId).financialTitle.findMany({
    where: { patientId, direction: 'RECEIVABLE', status: { in: ['OPEN', 'PARTIAL'] } },
    orderBy: [{ dueDate: 'asc' }, { code: 'asc' }],
    select: { id: true, code: true, description: true, dueDate: true, amount: true, paidAmount: true, installmentNumber: true, installmentTotal: true },
  });
}

export function ruleTemplates(tenantId: string) {
  return getTenantClient(tenantId).documentTemplate.findMany({ where: { active: true, kind: { in: TIPOS_DE_REGRA } }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
}

async function unsignedDocuments(tenantId: string, patientId: string, rules: DebtBlockRules): Promise<string[]> {
  if (rules.documentLevel === 'OFF' || !rules.documentTemplateIds.length) return [];
  const db = getTenantClient(tenantId);
  const modelos = await db.documentTemplate.findMany({ where: { id: { in: rules.documentTemplateIds }, kind: { in: TIPOS_DE_REGRA } }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  if (!modelos.length) return [];
  const [docs, aprovados] = await Promise.all([
    db.patientDocument.findMany({
      where: { patientId, templateId: { in: modelos.map((m) => m.id) } },
      orderBy: { createdAt: 'desc' },
      select: { templateId: true, signatures: { where: { status: 'SIGNED' }, take: 1, select: { id: true } } },
    }),
    rules.documentOnQuote ? db.quote.count({ where: { patientId, status: 'ACCEPTED' } }) : 0,
  ]);
  return modelos
    .filter((m) => {
      // Vale o documento mais novo de cada modelo: contrato refeito precisa de assinatura nova.
      const ultimo = docs.find((d) => d.templateId === m.id);
      return ultimo ? ultimo.signatures.length === 0 : aprovados > 0;
    })
    .map((m) => m.name);
}

async function moneyFacts(tenantId: string, patientId: string, today: Day): Promise<Omit<DebtFacts, 'unsigned'>> {
  let openCents = 0;
  let overdueCents = 0;
  let overdueDays = 0;
  for (const t of await openTitles(tenantId, patientId)) {
    const falta = Math.max(0, toCents(t.amount) - toCents(t.paidAmount));
    if (!falta) continue;
    openCents += falta;
    const atraso = daysBetween(dateToDay(t.dueDate), today);
    if (atraso > 0) {
      overdueCents += falta;
      overdueDays = Math.max(overdueDays, atraso);
    }
  }
  return { openCents, overdueCents, overdueDays };
}

export async function debtFacts(tenantId: string, patientId: string, today: Day, rules: DebtBlockRules): Promise<DebtFacts> {
  const [dinheiro, unsigned] = await Promise.all([moneyFacts(tenantId, patientId, today), unsignedDocuments(tenantId, patientId, rules)]);
  return { ...dinheiro, unsigned };
}

/**
 * O selo da ficha e da janela do agendamento. Nulo sem a função, para quem não
 * vê o financeiro e enquanto o financeiro antigo não foi copiado: aí "em dia"
 * poderia ser mentira.
 */
export async function patientDebtBadge(ctx: FinContext | null, patientId: string): Promise<DebtBadge | null> {
  if (!ctx || !ctx.can('fin_ver') || !(await debtBlockOn(ctx.tenantId))) return null;
  if (await legacyPending(ctx.tenantId)) return null;
  return debtBadge(await moneyFacts(ctx.tenantId, patientId, clinicToday() as Day));
}

// ─── Recepção ───────────────────────────────────────────────────────────────

export const BOOKING_RELEASE = 'BOOKING';

export interface BookingPendency {
  need: BookingNeed;
  /** O que está pendente. Vazio para quem não vê o financeiro: a pessoa só sabe que há pendência. */
  items: string[];
  /** Pedido de liberação desta pessoa para este paciente, se houver. */
  release: { id: string; status: 'PENDING' | 'APPROVED' | 'DENIED' } | null;
}

const NADA: BookingPendency = { need: 'NOTHING', items: [], release: null };

export async function bookingPendency(ctx: FinContext, patientId: string): Promise<BookingPendency> {
  const rules = ctx.settings.debtBlock;
  if (!hasDebtRules(rules) || !(await debtBlockOn(ctx.tenantId))) return NADA;
  const pendencias = pendenciesOf(rules, await debtFacts(ctx.tenantId, patientId, clinicToday() as Day, rules));
  const need = bookingNeed(strongestLevel(pendencias), ctx.role);
  if (need === 'NOTHING') return NADA;
  const pedido =
    need === 'RELEASE'
      ? await ctx.db.financialRelease.findFirst({
          where: { kind: BOOKING_RELEASE, requestedById: ctx.userId, usedAt: null, expiresAt: { gt: new Date() }, payload: { path: ['patientId'], equals: patientId } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, status: true },
        })
      : null;
  return {
    need,
    items: ctx.can('fin_ver') ? pendencias.map((p) => p.text) : [],
    release: pedido ? { id: pedido.id, status: pedido.status as 'PENDING' | 'APPROVED' | 'DENIED' } : null,
  };
}

export type BookingPermit = { ok: true; releaseId: string | null; how: 'CONFIRM' | 'RELEASE' | null } | { ok: false; message: string };

/** Pode agendar? `confirmed` é o "agendar mesmo assim" marcado na janela. */
export async function bookingPermit(ctx: FinContext, patientId: string, confirmed: boolean): Promise<BookingPermit> {
  const p = await bookingPendency(ctx, patientId);
  if (p.need === 'NOTHING') return { ok: true, releaseId: null, how: null };
  if (p.need === 'BLOCKED') return { ok: false, message: 'Este paciente tem uma pendência com a clínica. As regras não deixam agendar enquanto ela não for resolvida.' };
  if (p.need === 'RELEASE') {
    if (p.release?.status === 'APPROVED') return { ok: true, releaseId: p.release.id, how: 'RELEASE' };
    return { ok: false, message: 'Este paciente tem uma pendência. Peça a liberação de um dono ou administrador para agendar.' };
  }
  return confirmed ? { ok: true, releaseId: null, how: 'CONFIRM' } : { ok: false, message: 'Este paciente tem uma pendência. Marque "Agendar mesmo assim" para continuar.' };
}

/** Gasta a liberação junto com o agendamento. Falso se outra tela já a usou. */
export async function spendBookingRelease(tx: Tx, tenantId: string, releaseId: string): Promise<boolean> {
  const r = await tx.financialRelease.updateMany({ where: { id: releaseId, tenantId, kind: BOOKING_RELEASE, status: 'APPROVED', usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  return r.count === 1;
}

// ─── Agendamento online ─────────────────────────────────────────────────────

/** O paciente está impedido de marcar sozinho pelo site? Sem login: lê as regras pela clínica. */
export async function onlineBookingBlocked(tenantId: string, patientId: string): Promise<boolean> {
  if (!(await debtBlockOn(tenantId))) return false;
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const rules = readFinanceSettings(t?.settings).debtBlock;
  if (!hasDebtRules(rules)) return false;
  return stopsOnline(strongestLevel(pendenciesOf(rules, await debtFacts(tenantId, patientId, clinicToday() as Day, rules))));
}
