import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('conector do Flow: rotas (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { sign } = await import('./signature');
  const manifest = await import('@/app/api/flow/manifest/route');
  const execute = await import('@/app/api/flow/execute/route');
  const events = await import('@/app/api/flow/events/route');
  const describeRoute = await import('@/app/api/flow/describe/route');
  const { panelLink, pendingFor } = await import('./panel');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const t = await prisma.tenant.create({
    data: { clerkOrgId: `rotas_${suffix}`, name: 'Rotas', slug: `rotas-${suffix}` },
  });
  const pro = await prisma.professional.create({ data: { tenantId: t.id, name: 'Dra Rota' } });
  const pac = await prisma.patient.create({
    data: { tenantId: t.id, name: 'Paciente Rota', controlNumber: 1, phoneEncrypted: 'x' },
  });
  const appt = await prisma.appointment.create({
    data: {
      tenantId: t.id,
      patientId: pac.id,
      professionalId: pro.id,
      startTime: new Date('2099-01-05T09:00:00Z'),
      endTime: new Date('2099-01-05T09:30:00Z'),
    },
  });
  await prisma.flowConnection.create({ data: { tenantId: t.id, accountId: `acc_${suffix}` } });

  afterAll(async () => {
    await prisma.flowApproval.deleteMany({ where: { tenantId: t.id } });
    await prisma.flowConnection.deleteMany({ where: { tenantId: t.id } });
    await prisma.appointment.deleteMany({ where: { tenantId: t.id } });
    await prisma.patient.deleteMany({ where: { tenantId: t.id } });
    await prisma.professional.deleteMany({ where: { tenantId: t.id } });
    await prisma.clinicUnit.deleteMany({ where: { tenantId: t.id } });
    await prisma.tenant.delete({ where: { id: t.id } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const configurado = () => {
    vi.stubEnv('FLOW_URL', 'https://flow.example');
    vi.stubEnv('FLOW_CONNECTOR_KEY', 'chave');
    vi.stubEnv('FLOW_SIGNING_SECRET', 'segredo');
  };
  const pedido = (payload: unknown, secret = 'segredo') => {
    const body = payload === null ? '' : JSON.stringify(payload);
    return new Request('http://dc.local/api/flow/x', {
      method: payload === null ? 'GET' : 'POST',
      headers: { 'flow-signature': sign(secret, Math.floor(Date.now() / 1000), body) },
      body: payload === null ? undefined : body,
    });
  };
  const evento = (type: string, approvalId: string, externalRef = t.id) =>
    events.POST(
      pedido({
        id: `evt_${approvalId}_${type}`,
        type,
        data: { approval_id: approvalId, external_ref: externalRef, expires_at: '2099-01-01T00:00:00Z' },
      }),
    );

  it('sem as variáveis, as quatro rotas não existem', async () => {
    // Vale mesmo numa máquina que já tem o Flow configurado.
    for (const name of ['FLOW_URL', 'FLOW_CONNECTOR_KEY', 'FLOW_SIGNING_SECRET']) vi.stubEnv(name, '');
    for (const handler of [manifest.GET, execute.POST, events.POST, describeRoute.POST]) {
      expect((await handler(pedido({}))).status).toBe(404);
    }
    expect(await pendingFor(t.id, 'OWNER')).toBe(0);
  });

  it('recusa assinatura errada e corpo grande', async () => {
    configurado();
    expect((await execute.POST(pedido({}, 'outro'))).status).toBe(401);
    expect((await execute.POST(pedido({ x: 'a'.repeat(100_001) }))).status).toBe(413);
    expect(await (await manifest.GET(pedido(null))).json()).toMatchObject({ describe: true });
  });

  it('clínica sem ligação ativa não executa nada', async () => {
    configurado();
    const res = await execute.POST(
      pedido({ action_id: `a_${suffix}`, tool: 'listar_profissionais', args: {}, external_ref: 'outra' }),
    );
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'not_enabled' } });
  });

  it('avisos: repetido não duplica, e o resolvido antes não reabre', async () => {
    configurado();
    await evento('approval.requested', `apr_1_${suffix}`);
    await evento('approval.requested', `apr_1_${suffix}`);
    expect(await pendingFor(t.id, 'OWNER')).toBe(1);
    expect(await pendingFor(t.id, 'ADMIN')).toBe(1);
    expect(await pendingFor(t.id, 'RECEPTIONIST')).toBe(0);
    expect(await pendingFor(t.id, 'PROFESSIONAL')).toBe(0);
    await evento('approval.resolved', `apr_1_${suffix}`);
    await evento('approval.resolved', `apr_2_${suffix}`);
    await evento('approval.requested', `apr_2_${suffix}`);
    expect(await pendingFor(t.id, 'OWNER')).toBe(0);
    await evento('approval.requested', `apr_3_${suffix}`, 'outra');
    expect(await prisma.flowApproval.count({ where: { approvalId: `apr_3_${suffix}` } })).toBe(0);
  });

  it('descreve o pedido para quem aprova, só da própria clínica', async () => {
    configurado();
    const ask = async (tool: string, args: object, externalRef = t.id) =>
      (await describeRoute.POST(pedido({ tool, args, external_ref: externalRef }))).json();
    expect(await ask('remarcar_agendamento', { agendamentoId: appt.id, data: '2099-01-06', hora: '10:00' })).toEqual({
      ok: true,
      lines: [
        { label: 'Paciente', value: 'Paciente Rota' },
        { label: 'Profissional', value: 'Dra Rota' },
        { label: 'Quando', value: '05/01/2099 às 09:00' },
        { label: 'Novo horário', value: '06/01/2099 às 10:00' },
      ],
    });
    expect(await ask('cancelar_agendamento', { agendamentoId: 'outro' })).toEqual({
      ok: true,
      lines: [{ label: 'Agendamento', value: 'não encontrado' }],
    });
    expect(await ask('cancelar_agendamento', { agendamentoId: appt.id }, 'outra')).toEqual({ ok: false });
    // Só as ações têm descrição.
    expect(await ask('horarios_livres', { profissionalId: pro.id, data: '2099-01-05' })).toEqual({ ok: false });
  });

  it('o link do painel leva a pessoa e usa a chave de conector', async () => {
    configurado();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ url: 'https://flow.example/painel/entrar#t=x' }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await panelLink('acc_1', { ref: 'u1', name: 'Maria' })).toBe('https://flow.example/painel/entrar#t=x');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://flow.example/v1/connector/accounts/acc_1/panel-links');
    expect(init.headers.Authorization).toBe('Bearer chave');
    expect(JSON.parse(init.body)).toEqual({ person: { ref: 'u1', name: 'Maria' } });
    fetchMock.mockRejectedValue(new Error('fora do ar'));
    expect(await panelLink('acc_1', { ref: 'u1', name: 'Maria' })).toBeNull();
  });
});
