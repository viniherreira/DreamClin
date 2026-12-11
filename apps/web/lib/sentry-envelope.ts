/**
 * O mínimo para mandar um erro ao Sentry, sem o SDK: ler o DSN e montar o
 * "envelope" que a API de ingestão recebe. Puro e testado; quem envia é
 * `lib/observability.ts`.
 *
 * Só vai o tipo, a mensagem e a pilha do erro, mais o contexto que quem chama
 * passar. Nada de corpo de requisição, cookie ou endereço completo: os dados
 * são de pacientes (LGPD). E antes de sair, o texto passa por `redactText`, e o
 * erro do Prisma perde o bloco com os argumentos da chamada.
 */

export interface SentryTarget {
  /** Endereço do envelope, já com a chave pública na query. */
  url: string;
}

/** `https://<chave>@<host>/<projeto>` → endereço do envelope, ou null se o DSN não serve. */
export function parseDsn(dsn: string | undefined | null): SentryTarget | null {
  if (!dsn) return null;
  let u: URL;
  try {
    u = new URL(dsn.trim());
  } catch {
    return null;
  }
  const key = u.username;
  const parts = u.pathname.split('/').filter(Boolean);
  const projectId = parts.pop();
  if (!key || !projectId || !/^\d+$/.test(projectId) || (u.protocol !== 'https:' && u.protocol !== 'http:')) return null;
  const prefix = parts.length ? `/${parts.join('/')}` : '';
  return { url: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/?sentry_key=${key}&sentry_version=7` };
}

export interface ErrorEventInput {
  error: unknown;
  /** Identificador de 32 caracteres hexadecimais. */
  eventId: string;
  now: Date;
  environment: string;
  /** Rótulos curtos para filtrar no Sentry (rota, método, origem). */
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

const MAX_TEXT = 4000;
const cut = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);

/**
 * Tira de um texto o que parece dado pessoal: e-mail, CPF, telefone e
 * sequências longas de dígitos (RG, cartão do SUS, número de conta). Não é
 * perfeito — é a rede de segurança para o que escapar numa mensagem de erro.
 */
export function redactText(text: string): string {
  return text
    // Partes com tamanho máximo: sem isso, um texto enorme sem @ custa tempo quadrático.
    .replace(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}/g, '[email]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[cpf]')
    .replace(/(?:\+?55[\s-]?)?\(?\b\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}\b/g, '[telefone]')
    .replace(/\d{8,}/g, '[número]');
}

/** Aplica `redactText` a todo texto dentro de um valor (objetos e listas inclusive). */
export function redactValue<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactValue(v)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v)])) as T;
  }
  return value;
}

/**
 * Erro do Prisma: a mensagem traz o bloco da chamada com os argumentos — nome,
 * telefone, CPF cifrado do paciente. Fica só o código (P2002…), a operação
 * (`prisma.patient.create()`) e a última linha, que diz o motivo.
 */
function prismaSummary(error: Error): string | null {
  if (!error.name.startsWith('PrismaClient')) return null;
  const code = (error as { code?: unknown }).code;
  const lines = (error.message || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const call = /Invalid `([\w$.]+)\(/.exec(error.message)?.[1];
  const operation = call ? `${call}()` : null;
  const reason = lines.length ? lines[lines.length - 1] : '';
  return [typeof code === 'string' ? code : null, operation, reason && !reason.startsWith('Invalid `') ? reason : null]
    .filter(Boolean)
    .join(' — ') || '(erro do Prisma)';
}

/** Tipo e mensagem de qualquer coisa que tenha sido lançada, já sem dado pessoal. */
export function describeError(error: unknown): { type: string; value: string; stack?: string } {
  if (error instanceof Error) {
    const type = error.name || 'Error';
    const prisma = prismaSummary(error);
    const value = cut(redactText(prisma ?? (error.message || '(sem mensagem)')));
    let stack: string | undefined;
    if (error.stack) {
      // A pilha começa repetindo a mensagem: no Prisma, fica só a parte do "at …".
      stack = prisma
        ? [`${type}: ${value}`, ...error.stack.split('\n').filter((l) => /^\s+at /.test(l))].join('\n')
        : error.stack;
      stack = cut(redactText(stack));
    }
    return { type, value, stack };
  }
  if (typeof error === 'string') return { type: 'Error', value: cut(redactText(error)) };
  try {
    return { type: 'Error', value: cut(redactText(JSON.stringify(error))) };
  } catch {
    return { type: 'Error', value: cut(redactText(String(error))) };
  }
}

/** Monta o envelope (três linhas JSON) de um evento de erro. */
export function buildEnvelope(input: ErrorEventInput): string {
  const { type, value, stack } = describeError(input.error);
  const event = {
    event_id: input.eventId,
    timestamp: input.now.getTime() / 1000,
    platform: 'javascript',
    level: 'error',
    environment: input.environment,
    exception: { values: [{ type, value }] },
    tags: redactValue(input.tags ?? {}),
    extra: { ...redactValue(input.extra ?? {}), ...(stack ? { stack } : {}) },
  };
  return [
    JSON.stringify({ event_id: input.eventId, sent_at: input.now.toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n');
}
