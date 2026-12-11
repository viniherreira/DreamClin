import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const quem = vi.hoisted(() => ({ atual: null as null | { tenantId: string; userId: string; role: string } }));
vi.mock('@/lib/guard', () => ({ currentAccess: async () => quem.atual }));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('conectar pelo riaflo (banco)', async () => {
  const { prisma, decrypt } = await import('@clinicaiq/db');
  const { sign } = await import('./signature');
  const { decidirConexao } = await import('../app/riaflo/conectar/actions');
  const token = await import('@/app/api/flow/oauth/token/route');
  const events = await import('@/app/api/flow/events/route');
  const open = await import('@/app/api/flow/open/route');
  const { desconectar } = await import('../app/(app)/agentes/actions');

  const MESTRA = '2'.repeat(64);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const conta = (n: string) => `acc_${n}_${suffix}`;

  async function clinica(nome: string, piloto = true) {
    const t = await prisma.tenant.create({
      data: { clerkOrgId: `conectar_${nome}_${suffix}`, name: `Clínica ${nome}`, slug: `conectar-${nome}-${suffix}` },
    });
    await prisma.subscription.create({
      data: {
        tenantId: t.id,
        tier: 'PROFISSIONAL',
        status: 'ACTIVE',
        currentPeriodEnd: new Date('2099-01-01'),
        assistantEnabled: piloto,
      },
    });
    const user = await prisma.user.create({
      data: { tenantId: t.id, clerkUserId: `u_${nome}_${suffix}`, email: `${nome}@x.test`, name: `Dona ${nome}`, role: 'OWNER' },
    });
    return { id: t.id, user: user.id, name: t.name };
  }

  const a = await clinica('alfa');
  const b = await clinica('beta');
  const semPiloto = await clinica('gama', false);
  const ids = [a.id, b.id, semPiloto.id];

  const limpar = async () => {
    const where = { tenantId: { in: ids } };
    await prisma.flowAuthCode.deleteMany({ where });
    await prisma.flowApproval.deleteMany({ where });
    await prisma.flowConnection.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where });
  };

  beforeEach(async () => {
    await limpar();
    vi.stubEnv('FLOW_URL', 'https://flow.example');
    vi.stubEnv('FLOW_CONNECTOR_KEY', 'chave');
    vi.stubEnv('FLOW_SIGNING_SECRET', 'segredo');
    vi.stubEnv('ENCRYPTION_MASTER_KEY', MESTRA);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    quem.atual = null;
  });
  afterAll(async () => {
    await limpar();
    const where = { tenantId: { in: ids } };
    await prisma.user.deleteMany({ where });
    await prisma.subscription.deleteMany({ where });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  });

  const como = (c: typeof a, role = 'OWNER') => (quem.atual = { tenantId: c.id, userId: c.user, role });
  const desligado = () => {
    for (const name of ['FLOW_URL', 'FLOW_CONNECTOR_KEY', 'FLOW_SIGNING_SECRET']) vi.stubEnv(name, '');
  };

  const VERIFIER = 'v'.repeat(43);
  const REDIRECT = 'https://flow.example/painel/conexoes/retorno';
  const pedido = (extra: Record<string, string> = {}) => ({
    response_type: 'code',
    client_id: 'dreamclin',
    redirect_uri: REDIRECT,
    state: 'estado-123',
    code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'),
    code_challenge_method: 'S256',
    ...extra,
  });

  async function autorizado(c = a) {
    como(c);
    const r = await decidirConexao(pedido(), true);
    if (!r.ok) throw new Error(r.erro);
    return new URL(r.url).searchParams.get('code')!;
  }

  const trocar = async (code: string, extra: Record<string, string> = {}) => {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: 'dreamclin',
      client_secret: 'segredo',
      ...extra,
    });
    const res = await token.POST(
      new Request('http://dc.local/api/flow/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      }),
    );
    return { status: res.status, body: res.status === 404 ? null : await res.json() };
  };

  describe('autorização', () => {
    it('o proprietário autoriza e volta ao riaflo com código e estado', async () => {
      como(a);
      const r = await decidirConexao(pedido(), true);
      expect(r.ok).toBe(true);
      const url = new URL((r as { url: string }).url);
      expect(`${url.origin}${url.pathname}`).toBe(REDIRECT);
      expect(url.searchParams.get('state')).toBe('estado-123');
      const code = url.searchParams.get('code')!;
      expect(code.length).toBeGreaterThanOrEqual(43);
      const [linha] = await prisma.flowAuthCode.findMany({ where: { tenantId: a.id } });
      // Só o resumo do código fica no banco.
      expect(linha.codeHash).toBe(createHash('sha256').update(code).digest('hex'));
      expect(linha.userId).toBe(a.user);
      const minutos = (linha.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutos).toBeGreaterThan(4);
      expect(minutos).toBeLessThanOrEqual(5);
    });

    it('cancelar volta com access_denied e não cria código', async () => {
      como(a);
      const r = await decidirConexao(pedido(), false);
      expect(r).toEqual({ ok: true, url: `${REDIRECT}?error=access_denied&state=estado-123` });
      expect(await prisma.flowAuthCode.count({ where: { tenantId: a.id } })).toBe(0);
    });

    it.each([
      ['redirect_uri de fora', { redirect_uri: 'https://outro.example/painel/conexoes/retorno' }],
      ['redirect_uri com sobra', { redirect_uri: `${REDIRECT}?x=1` }],
      ['outro client_id', { client_id: 'outro' }],
      ['outro response_type', { response_type: 'token' }],
      ['PKCE sem S256', { code_challenge_method: 'plain' }],
      ['sem code_challenge', { code_challenge: '' }],
      ['sem state', { state: '' }],
    ])('recusa %s sem redirecionar, mesmo ao cancelar', async (_nome, extra) => {
      como(a);
      for (const autorizar of [true, false]) {
        const r = await decidirConexao(pedido(extra), autorizar);
        expect(r.ok).toBe(false);
        expect(r).not.toHaveProperty('url');
      }
      expect(await prisma.flowAuthCode.count({ where: { tenantId: a.id } })).toBe(0);
    });

    it('só o proprietário autoriza', async () => {
      for (const role of ['ADMIN', 'RECEPTIONIST', 'PROFESSIONAL']) {
        como(a, role);
        expect((await decidirConexao(pedido(), true)).ok).toBe(false);
      }
      quem.atual = null;
      expect((await decidirConexao(pedido(), true)).ok).toBe(false);
      expect(await prisma.flowAuthCode.count({ where: { tenantId: a.id } })).toBe(0);
    });

    it('clínica sem o piloto liberado não se liga', async () => {
      como(semPiloto);
      expect((await decidirConexao(pedido(), true)).ok).toBe(false);
      expect(await prisma.flowAuthCode.count({ where: { tenantId: semPiloto.id } })).toBe(0);
    });

    it('sem as variáveis, não autoriza', async () => {
      como(a);
      desligado();
      expect((await decidirConexao(pedido(), true)).ok).toBe(false);
    });
  });

  describe('troca do código', () => {
    it('devolve a clínica uma única vez', async () => {
      const code = await autorizado();
      expect(await trocar(code)).toEqual({ status: 200, body: { external_ref: a.id, name: a.name } });
      expect(await trocar(code)).toEqual({ status: 400, body: { error: 'invalid_grant' } });
    });

    it('verificador errado gasta o código', async () => {
      const code = await autorizado();
      expect(await trocar(code, { code_verifier: 'x'.repeat(43) })).toEqual({ status: 400, body: { error: 'invalid_grant' } });
      expect((await trocar(code)).status).toBe(400);
    });

    it('recusa redirect_uri diferente, código vencido e código inventado', async () => {
      const errado = await autorizado();
      expect((await trocar(errado, { redirect_uri: `${REDIRECT}/x` })).body).toEqual({ error: 'invalid_grant' });
      const vencido = await autorizado();
      await prisma.flowAuthCode.updateMany({ where: { tenantId: a.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await trocar(vencido)).body).toEqual({ error: 'invalid_grant' });
      expect((await trocar('nada')).body).toEqual({ error: 'invalid_grant' });
    });

    it('segredo ou client_id errado não gasta o código', async () => {
      const code = await autorizado();
      expect(await trocar(code, { client_secret: 'outro' })).toEqual({ status: 401, body: { error: 'invalid_client' } });
      expect((await trocar(code, { client_id: 'outro' })).status).toBe(401);
      expect((await trocar(code)).status).toBe(200);
    });

    it('campo faltando é invalid_request', async () => {
      for (const campo of ['grant_type', 'code', 'redirect_uri', 'code_verifier']) {
        expect(await trocar('qualquer', { [campo]: '' })).toEqual({ status: 400, body: { error: 'invalid_request' } });
      }
    });

    it('quem deixou de ser proprietário no meio do caminho não conclui', async () => {
      const code = await autorizado();
      await prisma.user.update({ where: { id: a.user }, data: { role: 'ADMIN' } });
      expect((await trocar(code)).body).toEqual({ error: 'invalid_grant' });
      await prisma.user.update({ where: { id: a.user }, data: { role: 'OWNER' } });
    });

    it('sem as variáveis, a rota não existe', async () => {
      desligado();
      expect((await trocar('x')).status).toBe(404);
    });
  });

  const aviso = (type: string, tenantId: string, accountId: string) => {
    const body = JSON.stringify({
      id: `evt_${type}_${accountId}`,
      type,
      data: { account_id: accountId, external_ref: tenantId },
    });
    return events.POST(
      new Request('http://dc.local/api/flow/events', {
        method: 'POST',
        headers: { 'flow-signature': sign('segredo', Math.floor(Date.now() / 1000), body) },
        body,
      }),
    );
  };

  /** O riaflo de mentira: emite chave admin e cria o agente. */
  function riaflo(agentes = 201) {
    const fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/keys')) return Response.json({ admin_key: 'admin-1' }, { status: 201 });
      if (url.endsWith('/v1/agents')) return Response.json({ key: 'chave-do-agente' }, { status: agentes });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const ligacao = (tenantId: string) => prisma.flowConnection.findUnique({ where: { tenantId } });
  const chaveDe = async (tenantId: string) => {
    const l = await ligacao(tenantId);
    return l?.assistantKeyEncrypted ? decrypt(l.assistantKeyEncrypted, MESTRA, tenantId) : null;
  };

  describe('avisos de conexão', () => {
    it('connection.created grava a ligação e cria o assistente só com consultas', async () => {
      const fetch = riaflo();
      expect((await aviso('connection.created', a.id, conta('1'))).status).toBe(200);
      expect(await ligacao(a.id)).toMatchObject({ accountId: conta('1'), disabledAt: null });
      expect(await chaveDe(a.id)).toBe('chave-do-agente');
      const [, init] = fetch.mock.calls.find(([url]) => url.endsWith('/v1/agents'))!;
      const enviado = JSON.parse(init.body);
      expect(enviado.name).toBe('assistente-da-equipe');
      expect(enviado.rules).toHaveLength(10);
      expect(enviado.rules.every((r: { mode: string }) => r.mode === 'allow')).toBe(true);
      expect(await prisma.auditLog.count({ where: { tenantId: a.id, action: 'flow.enabled' } })).toBe(1);

      // Repetido: não cria outro agente.
      fetch.mockClear();
      expect((await aviso('connection.created', a.id, conta('1'))).status).toBe(200);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('se o agente não nasce, responde erro e a repetição completa', async () => {
      riaflo(500);
      await expect(aviso('connection.created', a.id, conta('1'))).rejects.toThrow();
      expect(await ligacao(a.id)).toMatchObject({ accountId: conta('1'), assistantKeyEncrypted: null });
      riaflo();
      expect((await aviso('connection.created', a.id, conta('1'))).status).toBe(200);
      expect(await chaveDe(a.id)).toBe('chave-do-agente');
    });

    it('outra conta troca a ligação e descarta a chave antiga', async () => {
      await prisma.flowConnection.create({
        data: { tenantId: a.id, accountId: conta('velha'), assistantKeyEncrypted: 'lixo', disabledAt: new Date() },
      });
      riaflo();
      await aviso('connection.created', a.id, conta('nova'));
      expect(await ligacao(a.id)).toMatchObject({ accountId: conta('nova'), disabledAt: null });
      expect(await chaveDe(a.id)).toBe('chave-do-agente');
    });

    it('a mesma conta passando de uma clínica para outra leva a ligação', async () => {
      await prisma.flowConnection.create({ data: { tenantId: a.id, accountId: conta('1'), disabledAt: new Date() } });
      riaflo();
      expect((await aviso('connection.created', b.id, conta('1'))).status).toBe(200);
      expect(await ligacao(a.id)).toBeNull();
      expect(await ligacao(b.id)).toMatchObject({ accountId: conta('1'), disabledAt: null });
    });

    it('clínica desconhecida ou conta torta não grava nada', async () => {
      riaflo();
      expect((await aviso('connection.created', 'nao-existe', conta('1'))).status).toBe(200);
      expect((await aviso('connection.created', a.id, '../outra')).status).toBe(200);
      expect(await prisma.flowConnection.count({ where: { tenantId: { in: ids } } })).toBe(0);
    });

    it('connection.disabled desliga só a conta avisada e fecha os pedidos', async () => {
      await prisma.flowConnection.create({ data: { tenantId: a.id, accountId: conta('1') } });
      await prisma.flowApproval.create({
        data: { tenantId: a.id, approvalId: `apr_${suffix}`, expiresAt: new Date('2099-01-01') },
      });
      await aviso('connection.disabled', a.id, conta('outra'));
      expect((await ligacao(a.id))?.disabledAt).toBeNull();
      await aviso('connection.disabled', a.id, conta('1'));
      expect((await ligacao(a.id))?.disabledAt).not.toBeNull();
      expect(await prisma.flowApproval.count({ where: { tenantId: a.id, resolvedAt: null } })).toBe(0);
    });
  });

  describe('desconectar pela central', () => {
    const ligar = () => prisma.flowConnection.create({ data: { tenantId: a.id, accountId: conta('1') } });
    const responde = (status: number) => {
      const fetch = vi.fn().mockImplementation(async () => new Response(null, { status }));
      vi.stubGlobal('fetch', fetch);
      return fetch;
    };

    it('o proprietário desconecta nos dois lados', async () => {
      await ligar();
      const fetch = responde(204);
      como(a);
      expect(await desconectar()).toEqual({ ok: true });
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe(`https://flow.example/v1/connector/accounts/${conta('1')}/disconnect`);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body)).toEqual({ person: { ref: a.user, name: 'Dona alfa' } });
      expect((await ligacao(a.id))?.disabledAt).not.toBeNull();
      const [registro] = await prisma.auditLog.findMany({ where: { tenantId: a.id, action: 'flow.disabled' } });
      expect(registro.userId).toBe(a.user);
    });

    it('já desconectado no riaflo (404) desliga aqui também', async () => {
      await ligar();
      responde(404);
      como(a);
      expect(await desconectar()).toEqual({ ok: true });
      expect((await ligacao(a.id))?.disabledAt).not.toBeNull();
    });

    it('riaflo fora do ar não muda nada', async () => {
      await ligar();
      responde(500);
      como(a);
      expect((await desconectar()).ok).toBe(false);
      expect((await ligacao(a.id))?.disabledAt).toBeNull();
    });

    it('administrador não desconecta', async () => {
      await ligar();
      const fetch = responde(204);
      como(a, 'ADMIN');
      expect((await desconectar()).ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('abrir o painel', () => {
    const abrir = () =>
      open.POST(new Request('http://dc.local/api/flow/open', { method: 'POST', headers: { origin: 'http://dc.local', host: 'dc.local' } }));
    beforeEach(async () => {
      await prisma.flowConnection.create({ data: { tenantId: a.id, accountId: conta('1') } });
      como(a);
    });

    // A CSP tem form-action 'self': um 303 depois do formulário seria bloqueado.
    it('abre o link com uma página, sem redirecionamento HTTP', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ url: 'https://flow.example/painel/entrar#t=a&b' })));
      const res = await abrir();
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).toContain('content="0;url=https://flow.example/painel/entrar#t=a&amp;b"');
    });

    it('sem link de desenvolvimento, leva ao painel do riaflo', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
      const res = await abrir();
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('content="0;url=https://flow.example/painel/"');
    });
  });
});
