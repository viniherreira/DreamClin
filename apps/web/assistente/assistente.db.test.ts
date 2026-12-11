import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const quem = vi.hoisted(() => ({ atual: null as null | { tenantId: string; userId: string; role: string } }));
vi.mock('@/lib/guard', () => ({ currentAccess: async () => quem.atual }));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= Buffer.alloc(32, 7).toString('base64');

describe.skipIf(!process.env.DATABASE_URL)('assistente da equipe (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { POST } = await import('../app/api/assistente/route');
  const { GET } = await import('../app/api/assistente/conversas/route');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  async function clinica(nome: string, liberada: boolean) {
    const t = await prisma.tenant.create({
      data: { clerkOrgId: `ast_${nome}_${suffix}`, name: nome, slug: `ast-${nome}-${suffix}` },
    });
    await prisma.subscription.create({
      data: {
        tenantId: t.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'),
        assistantEnabled: liberada,
      },
    });
    const user = await prisma.user.create({
      data: { tenantId: t.id, clerkUserId: `a_${nome}_${suffix}`, email: `${nome}@x.test`, name: `Maria ${nome}`, role: 'OWNER' },
    });
    await prisma.flowConnection.create({
      data: {
        tenantId: t.id,
        accountId: `acc_ast_${nome}_${suffix}`,
        assistantKeyEncrypted: encrypt('flow_agent_secreta', process.env.ENCRYPTION_MASTER_KEY!, t.id),
      },
    });
    return { id: t.id, user: user.id };
  }

  const a = await clinica('alfa', true);
  const b = await clinica('beta', false);

  afterAll(async () => {
    for (const { id } of [a, b]) {
      const where = { where: { tenantId: id } };
      await prisma.assistantConversation.deleteMany(where);
      await prisma.flowConnection.deleteMany(where);
      await prisma.user.deleteMany(where);
      await prisma.subscription.deleteMany(where);
      await prisma.tenant.delete({ where: { id } });
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    quem.atual = null;
  });

  const resposta = {
    messages: [
      { role: 'user', content: [{ type: 'text', text: '[contexto] Hoje é 2026-12-01.' }, { type: 'text', text: 'quem vem amanhã?' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'A Joana, às 10:00.' }] },
    ],
    text: 'A Joana, às 10:00.',
    tools: [{ name: 'dreamclin__agenda_do_dia', ok: true }],
    usage: { model: 'claude-x', input: 30, cache_read: 200, cache_write: 10, output: 12 },
    stop: 'done',
  };

  function cerebro(status = 200, body: unknown = resposta) {
    vi.stubEnv('FLOW_URL', 'https://flow.example');
    vi.stubEnv('FLOW_CONNECTOR_KEY', 'chave');
    vi.stubEnv('FLOW_SIGNING_SECRET', 'segredo');
    vi.stubEnv('BRAIN_URL', 'https://brain.example/');
    vi.stubEnv('BRAIN_KEY', 'chave-do-cerebro');
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const como = (c: typeof a, role = 'OWNER') => (quem.atual = { tenantId: c.id, userId: c.user, role });
  const perguntar = (pergunta: unknown, conversaId?: string) =>
    POST(new Request('https://app.example/api/assistente', { method: 'POST', body: JSON.stringify({ pergunta, conversaId }) }));

  it('só existe com tudo ligado: login, liberação, variáveis e chave do agente', async () => {
    expect((await perguntar('oi')).status).toBe(404);
    como(a);
    for (const name of ['FLOW_URL', 'FLOW_CONNECTOR_KEY', 'FLOW_SIGNING_SECRET', 'BRAIN_URL', 'BRAIN_KEY']) vi.stubEnv(name, '');
    expect((await perguntar('oi')).status).toBe(404); // sem as variáveis
    cerebro();
    como(b);
    expect((await perguntar('oi')).status).toBe(404); // clínica não liberada
    como(a);
    await prisma.flowConnection.update({ where: { tenantId: a.id }, data: { disabledAt: new Date() } });
    expect((await perguntar('oi')).status).toBe(404);
    await prisma.flowConnection.update({ where: { tenantId: a.id }, data: { disabledAt: null } });
  });

  it('manda ao cérebro a pessoa e a chave, e guarda a conversa cifrada com o gasto', async () => {
    const fetch = cerebro();
    como(a);
    const r = await perguntar('quem vem amanhã?');
    expect(r.status).toBe(200);
    const dado = await r.json();
    expect(dado).toMatchObject({ texto: 'A Joana, às 10:00.' });

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://brain.example/v1/answer');
    expect(init.headers.Authorization).toBe('Bearer chave-do-cerebro');
    expect(JSON.parse(init.body)).toMatchObject({
      profile: 'assistente-da-equipe',
      agent_key: 'flow_agent_secreta',
      person: { ref: a.user, name: 'Maria alfa' },
      messages: [{ role: 'user', content: 'quem vem amanhã?' }],
    });

    const linhas = await prisma.assistantMessage.findMany({ where: { tenantId: a.id }, orderBy: { seq: 'asc' } });
    expect(linhas).toHaveLength(2);
    expect(JSON.stringify(linhas)).not.toContain('Joana');
    expect(linhas[1]).toMatchObject({ model: 'claude-x', inputTokens: 40, cacheReadTokens: 200, outputTokens: 12 });
    expect(linhas[1].tools).toEqual(['dreamclin__agenda_do_dia']);

    // A pergunta seguinte leva o histórico decifrado.
    await perguntar('e depois?', dado.conversaId);
    const enviado = JSON.parse(fetch.mock.calls[1][1].body).messages;
    expect(enviado).toHaveLength(3);
    expect(enviado[1].content[0].text).toBe('A Joana, às 10:00.');
  });

  it('cada um vê só as suas conversas', async () => {
    cerebro();
    como(a);
    const { conversaId } = await (await perguntar('segredo meu')).json();
    const outra = await prisma.user.create({
      data: { tenantId: a.id, clerkUserId: `o_${suffix}`, email: 'o@x.test', name: 'Outra', role: 'ADMIN' },
    });
    quem.atual = { tenantId: a.id, userId: outra.id, role: 'ADMIN' };
    expect((await perguntar('oi', conversaId)).status).toBe(404);
    const lista = await GET(new Request(`https://app.example/api/assistente/conversas?id=${conversaId}`));
    expect(lista.status).toBe(404);
  });

  it('cérebro fora do ar: avisa e não guarda pergunta sem resposta', async () => {
    cerebro(500, {});
    como(a);
    const antes = await prisma.assistantMessage.count({ where: { tenantId: a.id } });
    const r = await perguntar('oi');
    expect(r.status).toBe(502);
    expect((await r.json()).erro).toBe('O assistente não respondeu. Tente de novo.');
    expect(await prisma.assistantMessage.count({ where: { tenantId: a.id } })).toBe(antes);
  });

  it('pergunta vazia ou grande demais é recusada antes de gastar', async () => {
    const fetch = cerebro();
    como(a);
    for (const ruim of ['', '   ', 'x'.repeat(2001), 42]) expect((await perguntar(ruim)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
});
