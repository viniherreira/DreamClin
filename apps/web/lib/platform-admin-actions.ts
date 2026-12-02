/**
 * Regras das ações do painel admin, sem banco: o que pode ser feito em cada
 * assinatura e o que muda. As Server Actions em `app/admin/clinicas/[id]`
 * só aplicam o que sai daqui.
 */

export const TRIAL_EXTENSION_DAYS = [7, 14, 30] as const;
export type TrialExtensionDays = (typeof TRIAL_EXTENSION_DAYS)[number];

const DAY_MS = 86_400_000;

export interface TrialSnapshot {
  status: string;
  trialEndsAt: Date | null;
  complimentary: boolean;
  asaasSubscriptionId: string | null;
}

/**
 * Estender o teste grátis. Só para quem ainda não assinou: quem tem assinatura
 * no Asaas já tem a primeira fatura marcada, e mexer no teste não a move.
 * O prazo novo conta de hoje, se o teste já acabou, ou do fim atual.
 */
export function trialExtension(
  sub: TrialSnapshot,
  days: number,
  now: Date,
): { ok: true; trialEndsAt: Date } | { ok: false; error: string } {
  if (!(TRIAL_EXTENSION_DAYS as readonly number[]).includes(days)) return { ok: false, error: 'Prazo inválido.' };
  if (sub.complimentary) return { ok: false, error: 'A clínica está em cortesia: não há teste para estender.' };
  if (sub.asaasSubscriptionId) return { ok: false, error: 'A clínica já assinou: o teste não pode ser estendido.' };
  if (sub.status === 'CANCELLED') return { ok: false, error: 'A assinatura foi cancelada pela clínica.' };
  const base = sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : now;
  return { ok: true, trialEndsAt: new Date(base.getTime() + days * DAY_MS) };
}

/** O motivo da cortesia fica na assinatura, para quem ler a tabela daqui a um ano. */
export function complimentaryNote(raw: unknown): { ok: true; note: string } | { ok: false; error: string } {
  const note = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (note.length < 3) return { ok: false, error: 'Escreva o motivo da cortesia.' };
  if (note.length > 300) return { ok: false, error: 'Motivo muito longo (até 300 caracteres).' };
  return { ok: true, note };
}
