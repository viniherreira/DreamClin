/**
 * Convite para avaliar a clínica no Google. Puro e testado; quem lê o banco e
 * manda é `review-invites-server.ts`.
 *
 * O convite vai para todo mundo que foi atendido, sem perguntar antes se a
 * pessoa gostou: escolher só os satisfeitos é contra as regras do Google.
 */

export const REVIEW_AFTER_HOURS = { min: 1, max: 72, padrao: 3 } as const;
export const REVIEW_EVERY_MONTHS = { min: 1, max: 24, padrao: 6 } as const;

/** Os endereços que o Google usa no link de avaliação. */
const DOMINIOS = ['g.page', 'google.com', 'google.com.br', 'goo.gl', 'share.google'];

/** O link conferido, ou o que dizer para a pessoa. Vazio vale: é "sem link". */
export function checkReviewLink(raw: string): { ok: true; url: string | null } | { ok: false; message: string } {
  const texto = raw.trim();
  if (!texto) return { ok: true, url: null };
  const errado = { ok: false as const, message: 'Este não parece um link do Google. Copie no Perfil da Empresa, em Pedir avaliações.' };
  if (texto.length > 500) return errado;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(texto) ? texto : `https://${texto}`);
  } catch {
    return errado;
  }
  const host = u.hostname.toLowerCase();
  if (u.username || u.password || u.port || !DOMINIOS.some((d) => host === d || host.endsWith(`.${d}`))) return errado;
  u.protocol = 'https:';
  return { ok: true, url: u.toString() };
}

/** Meses para trás, sem pular de mês (31/08 menos 6 = 28/02). */
export function monthsBefore(d: Date, months: number): Date {
  const out = new Date(d);
  const dia = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() - months);
  out.setUTCDate(Math.min(dia, new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate()));
  return out;
}

export interface ReviewFacts {
  status: string;
  hasLink: boolean;
  optedOut: boolean;
  patientActive: boolean;
  /** O último convite que saiu para este paciente. */
  lastInviteAt: Date | null;
}

export type ReviewBlock = 'NOT_ATTENDED' | 'NO_LINK' | 'OPTED_OUT' | 'INACTIVE' | 'TOO_SOON';

/** Por que este convite não pode sair, ou null. */
export function reviewBlock(f: ReviewFacts, everyMonths: number, now: Date): ReviewBlock | null {
  if (f.status !== 'ATTENDED') return 'NOT_ATTENDED';
  if (!f.patientActive) return 'INACTIVE';
  if (f.optedOut) return 'OPTED_OUT';
  if (!f.hasLink) return 'NO_LINK';
  if (f.lastInviteAt && f.lastInviteAt > monthsBefore(now, everyMonths)) return 'TOO_SOON';
  return null;
}

export const REVIEW_BLOCK_TEXT: Record<ReviewBlock, string> = {
  NOT_ATTENDED: 'O convite só vai para quem compareceu.',
  NO_LINK: 'Falta o link do Google desta unidade. Cadastre em Configurações, na aba Clínica.',
  OPTED_OUT: 'Este paciente pediu para não receber mensagens.',
  INACTIVE: 'Este paciente está inativo.',
  TOO_SOON: 'Este paciente já recebeu um convite há pouco tempo.',
};

/** A situação do convite: a linha do WhatsApp manda; sem ela, vale se a Meta aceitou. */
export const inviteStatus = (sent: boolean, message: string | null | undefined): string => (!sent ? 'FAILED' : !message || message === 'PENDING' ? 'SENT' : message);

export const INVITE_STATUS_TEXT: Record<string, string> = { SENT: 'enviado', DELIVERED: 'entregue', READ: 'lido', FAILED: 'não chegou' };

export interface ReviewReport {
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  /** 0 a 100, sobre os que saíram. */
  readPercent: number;
}

/** Lido conta como entregue. O que falhou não entra nos enviados. */
export function reviewReport(statuses: readonly string[]): ReviewReport {
  const conta = (st: string) => statuses.filter((x) => x === st).length;
  const failed = conta('FAILED');
  const read = conta('READ');
  const delivered = read + conta('DELIVERED');
  const sent = delivered + conta('SENT');
  return { sent, delivered, read, failed, readPercent: sent ? Math.round((read / sent) * 100) : 0 };
}
