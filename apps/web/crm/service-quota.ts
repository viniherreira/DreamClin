import { addDays, clinicDay, dayStart, monthEnd, monthStart } from './period';

/**
 * As mensagens de atendimento grátis do mês (regra da Meta desde 1º/10/2026):
 * cada número tem 1.000 mensagens comuns entregues por mês sem custo. Mensagem
 * comum é tudo o que não é modelo aprovado: resposta na conversa, robô e aviso
 * da agenda dentro das 24 horas. Da 1.001ª em diante a Meta cobra cada uma, no
 * cartão cadastrado nela; sem cartão, elas param de ser entregues.
 *
 * Quem conta é a Meta (`pricing_analytics`); aqui só somamos o que ela devolve.
 * Puro: roda no servidor e na tela.
 */

export const FREE_SERVICE_PER_MONTH = 1000;
/** A partir de quanto a tela avisa que as grátis estão acabando. */
const NEAR_AT = 0.8;

export interface UsagePoint {
  category: string;
  type: string;
  volume: number;
  cost: number;
  phone: string | null;
}

export interface ServiceUsage {
  /** Mensagens comuns que saíram dentro das grátis do mês. */
  free: number;
  /** Mensagens comuns que a Meta já cobrou neste mês. */
  paid: number;
  /** Quanto a Meta cobrou por elas, na moeda da conta (aproximado). */
  paidCost: number;
  /** Mensagens comuns sem custo pela janela do anúncio (não gastam as grátis). */
  adFree: number;
  currency: string | null;
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');

/**
 * Soma o uso das mensagens comuns do número da clínica. A conta na Meta pode
 * ter mais de um número: quando a Meta diz de qual número é cada pedaço, ficam
 * só os deste; quando não diz, vale tudo.
 */
export function summarizeService(points: readonly UsagePoint[], phone: string | null, currency: string | null = null): ServiceUsage {
  const meu = digits(phone);
  const comTelefone = points.some((p) => digits(p.phone));
  const u: ServiceUsage = { free: 0, paid: 0, paidCost: 0, adFree: 0, currency };
  for (const p of points) {
    if (p.category !== 'SERVICE') continue;
    if (meu && comTelefone && digits(p.phone) !== meu) continue;
    if (p.type === 'FREE_CUSTOMER_SERVICE') u.free += p.volume;
    else if (p.type === 'FREE_ENTRY_POINT') u.adFree += p.volume;
    else if (p.type === 'REGULAR') {
      u.paid += p.volume;
      u.paidCost += p.cost;
    }
  }
  u.paidCost = Math.round(u.paidCost * 100) / 100;
  return u;
}

export type QuotaLevel = 'ok' | 'near' | 'over';

export interface ServiceQuota {
  used: number;
  limit: number;
  left: number;
  /** 0 a 100, para a barra. */
  percent: number;
  level: QuotaLevel;
}

/** Onde a clínica está nas grátis do mês. Cobrança já feita é sinal de que acabaram, mesmo com a conta da Meta atrasada. */
export function serviceQuota(u: Pick<ServiceUsage, 'free' | 'paid'>): ServiceQuota {
  const limit = FREE_SERVICE_PER_MONTH;
  const used = Math.min(limit, Math.max(0, Math.round(u.free)));
  const over = u.paid > 0 || used >= limit;
  return {
    used: over ? limit : used,
    limit,
    left: over ? 0 : limit - used,
    percent: over ? 100 : Math.round((used / limit) * 100),
    level: over ? 'over' : used >= limit * NEAR_AT ? 'near' : 'ok',
  };
}

/** O mês de agora no horário de Brasília: do dia 1º até agora, e o dia em que as grátis voltam. */
export function serviceMonth(now: Date = new Date()): { start: Date; end: Date; key: string; resetsOn: string } {
  const hoje = clinicDay(now);
  const primeiro = monthStart(hoje);
  return { start: dayStart(primeiro), end: now, key: primeiro.slice(0, 7), resetsOn: addDays(monthEnd(hoje), 1) };
}

/** "R$ 1,48" na moeda da conta; null quando a Meta não disse a moeda. */
export function formatUsageCost(value: number, currency: string | null): string | null {
  if (!currency || !Number.isFinite(value)) return null;
  try {
    return value.toLocaleString('pt-BR', { style: 'currency', currency });
  } catch {
    return null;
  }
}
