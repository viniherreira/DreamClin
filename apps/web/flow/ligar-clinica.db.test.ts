import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

/** O que o `flow-enable.ts` roda. */
describe.skipIf(!process.env.DATABASE_URL)('ligar clínica ao riaflo pelo script (banco)', async () => {
  const { prisma, ligarClinica, decrypt } = await import('@clinicaiq/db');
  const MESTRA = '3'.repeat(64);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const t = await prisma.tenant.create({
    data: { clerkOrgId: `script_${suffix}`, name: 'Script', slug: `script-${suffix}` },
  });
  const conta = (n: string) => `acc_${n}_${suffix}`;
  const opcoes = { tenantId: t.id, url: 'https://flow.example', connectorKey: 'chave', masterKey: MESTRA };

  const limpar = async () => {
    await prisma.flowConnection.deleteMany({ where: { tenantId: t.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: t.id } });
  };
  beforeEach(limpar);
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await limpar();
    await prisma.tenant.delete({ where: { id: t.id } });
  });

  function riaflo(rotas: Record<string, () => Response>) {
    const fetch = vi.fn().mockImplementation(async (url: string) => {
      const caminho = new URL(url).pathname;
      const rota = rotas[caminho];
      if (caminho === '/v1/agents') return Response.json({ key: 'agente' }, { status: 201 });
      return rota ? rota() : new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const criada = (n: string) => () => Response.json({ account_id: conta(n), admin_key: `admin-${n}` }, { status: 201 });
  const chave = (n: string) => () => Response.json({ admin_key: `admin-${n}` }, { status: 201 });
  const ligacao = () => prisma.flowConnection.findUnique({ where: { tenantId: t.id } });

  it('clínica nova: cria a conta, o assistente e entrega a chave admin uma vez', async () => {
    riaflo({ '/v1/connector/accounts': criada('1') });
    expect(await ligarClinica(opcoes)).toEqual({ accountId: conta('1'), adminKey: 'admin-1', assistente: 'criado' });
    const l = await ligacao();
    expect(l).toMatchObject({ accountId: conta('1'), disabledAt: null });
    expect(decrypt(l!.assistantKeyEncrypted!, MESTRA, t.id)).toBe('agente');
  });

  it('religa a mesma conta quando o riaflo ainda a reconhece', async () => {
    await prisma.flowConnection.create({
      data: { tenantId: t.id, accountId: conta('1'), assistantKeyEncrypted: 'guardada', disabledAt: new Date() },
    });
    riaflo({ [`/v1/connector/accounts/${conta('1')}/keys`]: chave('1') });
    expect(await ligarClinica(opcoes)).toEqual({ accountId: conta('1'), assistente: 'ja_tem' });
    expect(await ligacao()).toMatchObject({ disabledAt: null, assistantKeyEncrypted: 'guardada' });
  });

  it('desconectada no riaflo: pede outra conta e troca a chave do assistente', async () => {
    await prisma.flowConnection.create({
      data: { tenantId: t.id, accountId: conta('1'), assistantKeyEncrypted: 'velha', disabledAt: new Date() },
    });
    riaflo({ '/v1/connector/accounts': criada('2') });
    expect(await ligarClinica(opcoes)).toEqual({ accountId: conta('2'), adminKey: 'admin-2', assistente: 'criado' });
    const l = await ligacao();
    expect(l?.accountId).toBe(conta('2'));
    expect(decrypt(l!.assistantKeyEncrypted!, MESTRA, t.id)).toBe('agente');
  });

  it('clínica que já tem conta no riaflo aproveita a conta', async () => {
    riaflo({
      '/v1/connector/accounts': () =>
        Response.json({ error: { code: 'connection_exists', account_id: conta('3') } }, { status: 409 }),
      [`/v1/connector/accounts/${conta('3')}/keys`]: chave('3'),
    });
    expect(await ligarClinica(opcoes)).toMatchObject({ accountId: conta('3'), assistente: 'criado' });
  });

  it('sem a chave mestra, liga sem o assistente', async () => {
    riaflo({ '/v1/connector/accounts': criada('1') });
    expect(await ligarClinica({ ...opcoes, masterKey: undefined })).toMatchObject({ assistente: 'sem_chave_mestra' });
    expect((await ligacao())?.assistantKeyEncrypted).toBeNull();
  });

  it('recusa do riaflo não grava nada', async () => {
    riaflo({ '/v1/connector/accounts': () => new Response('{}', { status: 401 }) });
    await expect(ligarClinica(opcoes)).rejects.toThrow('401');
    expect(await ligacao()).toBeNull();
  });
});
