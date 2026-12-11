import { describe, expect, it } from 'vitest';
import { buildEnvelope, describeError, parseDsn, redactText, redactValue } from './sentry-envelope';

describe('parseDsn', () => {
  it('monta o endereço do envelope', () => {
    expect(parseDsn('https://abc123@o42.ingest.us.sentry.io/4507')).toEqual({
      url: 'https://o42.ingest.us.sentry.io/api/4507/envelope/?sentry_key=abc123&sentry_version=7',
    });
  });

  it('mantém o prefixo de caminho de um Sentry próprio', () => {
    expect(parseDsn('https://k@sentry.exemplo.com/base/9')?.url).toBe(
      'https://sentry.exemplo.com/base/api/9/envelope/?sentry_key=k&sentry_version=7',
    );
  });

  it.each([undefined, '', 'não é url', 'https://sentry.io/123', 'https://k@sentry.io/', 'https://k@sentry.io/abc', 'ftp://k@sentry.io/1'])(
    'recusa %j',
    (dsn) => {
      expect(parseDsn(dsn)).toBeNull();
    },
  );
});

describe('describeError', () => {
  it('lê tipo, mensagem e pilha de um Error', () => {
    const e = new TypeError('x is undefined');
    const d = describeError(e);
    expect(d.type).toBe('TypeError');
    expect(d.value).toBe('x is undefined');
    expect(d.stack).toContain('TypeError');
  });

  it('aceita texto e objeto lançados', () => {
    expect(describeError('falhou')).toEqual({ type: 'Error', value: 'falhou' });
    expect(describeError({ code: 7 })).toEqual({ type: 'Error', value: '{"code":7}' });
  });

  it('corta mensagem enorme', () => {
    expect(describeError(new Error('a'.repeat(10_000))).value.length).toBeLessThanOrEqual(4001);
  });
});

describe('buildEnvelope', () => {
  it('gera cabeçalho, item e evento em três linhas', () => {
    const now = new Date('2026-11-03T12:00:00Z');
    const linhas = buildEnvelope({
      error: new Error('quebrou'),
      eventId: 'a'.repeat(32),
      now,
      environment: 'production',
      tags: { route: '/orcamento/[token]' },
    }).split('\n');
    expect(linhas).toHaveLength(3);
    expect(JSON.parse(linhas[0])).toEqual({ event_id: 'a'.repeat(32), sent_at: '2026-11-03T12:00:00.000Z' });
    expect(JSON.parse(linhas[1])).toEqual({ type: 'event' });
    const ev = JSON.parse(linhas[2]);
    expect(ev.exception.values[0]).toEqual({ type: 'Error', value: 'quebrou' });
    expect(ev.tags).toEqual({ route: '/orcamento/[token]' });
    expect(ev.environment).toBe('production');
    expect(ev.timestamp).toBe(now.getTime() / 1000);
    expect(typeof ev.extra.stack).toBe('string');
  });
});

describe('redactText', () => {
  it('tira e-mail, CPF, telefone e números longos (11 dígitos soltos podem ser CPF ou celular: saem do mesmo jeito)', () => {
    expect(redactText('falhou para ana.souza+x@exemplo.com.br')).toBe('falhou para [email]');
    expect(redactText('cpf 123.456.789-09 e 12345678909')).toBe('cpf [cpf] e [cpf]');
    expect(redactText('ligar (11) 98765-4321 ou +55 11 987654321 ou 1133334444')).toBe(
      'ligar [telefone] ou [telefone] ou [telefone]',
    );
    expect(redactText('cartão SUS 898001234567890')).toBe('cartão SUS [número]');
  });

  it('não estraga o que não é dado pessoal', () => {
    const texto = 'TypeError: x is undefined\n    at run (/var/task/app/page.js:123:45) em 2026-12-10, porta 5432, P2002';
    expect(redactText(texto)).toBe(texto);
  });

  it('redactValue entra em objetos e listas', () => {
    expect(redactValue({ a: 'x@y.com', b: [1, 'tel 11 98765-4321'], c: { d: 7 } })).toEqual({
      a: '[email]',
      b: [1, 'tel [telefone]'],
      c: { d: 7 },
    });
  });
});

describe('describeError sem dado pessoal', () => {
  function prismaError(message: string, code?: string) {
    const e = new Error(message) as Error & { code?: string };
    e.name = 'PrismaClientKnownRequestError';
    if (code) e.code = code;
    return e;
  }

  it('erro do Prisma: fica o código, a operação e o motivo, sem os argumentos', () => {
    const e = prismaError(
      [
        '',
        'Invalid `prisma.patient.create()` invocation in',
        'C:\\app\\lib\\patients.ts:42:7',
        '',
        '  39 const p = await prisma.patient.create({',
        '  40   data: {',
        '  41     name: "Maria da Silva",',
        '→ 42     phone: "11987654321",',
        '',
        'Unique constraint failed on the fields: (`tenantId`,`cpfHash`)',
      ].join('\n'),
      'P2002',
    );
    const d = describeError(e);
    expect(d.type).toBe('PrismaClientKnownRequestError');
    expect(d.value).toBe('P2002 — prisma.patient.create() — Unique constraint failed on the fields: (`tenantId`,`cpfHash`)');
    expect(d.stack).not.toContain('Maria');
    expect(d.stack).not.toContain('11987654321');
    expect(d.stack?.split('\n')[0]).toBe(`PrismaClientKnownRequestError: ${d.value}`);
  });

  it('mensagem e pilha de erro comum passam pela limpeza', () => {
    const d = describeError(new Error('paciente joao@exemplo.com sem telefone 11 98765-4321'));
    expect(d.value).toBe('paciente [email] sem telefone [telefone]');
    expect(d.stack).not.toContain('joao@exemplo.com');
  });

  it('texto e objeto lançados também', () => {
    expect(describeError('cpf 123.456.789-09').value).toBe('cpf [cpf]');
    expect(describeError({ email: 'a@b.com' }).value).toBe('{"email":"[email]"}');
  });

  it('o envelope limpa as tags e o contexto', () => {
    const ev = JSON.parse(
      buildEnvelope({
        error: new Error('x'),
        eventId: 'b'.repeat(32),
        now: new Date('2026-12-10T12:00:00Z'),
        environment: 'test',
        tags: { quem: 'a@b.com' },
        extra: { detalhe: { telefone: '(11) 98765-4321' } },
      }).split('\n')[2],
    );
    expect(ev.tags).toEqual({ quem: '[email]' });
    expect(ev.extra.detalhe).toEqual({ telefone: '[telefone]' });
  });
});
