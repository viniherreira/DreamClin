import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const quem = vi.hoisted(() => ({ atual: null as null | { tenantId: string; userId: string; role: string } }));
vi.mock('@/lib/guard', () => ({ currentAccess: async () => quem.atual }));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('central de agentes (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { centralAccess } = await import('./acesso');
  const { nomesDe } = await import('./nomes');
  const { decidir, mudarAgente } = await import('../app/(app)/agentes/actions');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const apr = `apr_${'c'.repeat(32)}`;

  async function clinica(nome: string, ligada: boolean) {
    const t = await prisma.tenant.create({
      data: { clerkOrgId: `central_${nome}_${suffix}`, name: nome, slug: `central-${nome}-${suffix}` },
    });
    await prisma.subscription.create({
      data: { tenantId: t.id, tier: 'PROFISSIONAL', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') },
    });
    const user = await prisma.user.create({
      data: { tenantId: t.id, clerkUserId: `u_${nome}_${suffix}`, email: `${nome}@x.test`, name: `Dona ${nome}`, role: 'OWNER' },
    });
    const pro = await prisma.professional.create({ data: { tenantId: t.id, name: `Dra ${nome}` } });
    const paciente = await prisma.patient.create({ data: { tenantId: t.id, name: `Joana ${nome}`, controlNumber: 1, phoneEncrypted: 'x' } });
    const proc = await prisma.procedure.create({ data: { tenantId: t.id, name: 'Limpeza', basePrice: 1, durationMinutes: 30 } });
    const ag = await prisma.appointment.create({
      data: {
        tenantId: t.id,
        patientId: paciente.id,
        professionalId: pro.id,
        startTime: new Date('2099-01-05T09:00:00Z'),
        endTime: new Date('2099-01-05T09:30:00Z'),
      },
    });
    if (ligada) await prisma.flowConnection.create({ data: { tenantId: t.id, accountId: `acc_${nome}_${suffix}` } });
    return { id: t.id, user: user.id, pro: pro.id, paciente: paciente.id, proc: proc.id, ag: ag.id, nome };
  }

  const a = await clinica('alfa', true);
  const b = await clinica('beta', false);

  afterAll(async () => {
    for (const { id } of [a, b]) {
      await prisma.flowApproval.deleteMany({ where: { tenantId: id } });
      await prisma.flowConnection.deleteMany({ where: { tenantId: id } });
      await prisma.appointment.deleteMany({ where: { tenantId: id } });
      await prisma.procedure.deleteMany({ where: { tenantId: id } });
      await prisma.patient.deleteMany({ where: { tenantId: id } });
      await prisma.professional.deleteMany({ where: { tenantId: id } });
      await prisma.user.deleteMany({ where: { tenantId: id } });
      await prisma.subscription.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.delete({ where: { id } });
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    quem.atual = null;
  });

  function ligado(status = 200, body: unknown = {}) {
    vi.stubEnv('FLOW_URL', 'https://flow.example');
    vi.stubEnv('FLOW_CONNECTOR_KEY', 'chave');
    vi.stubEnv('FLOW_SIGNING_SECRET', 'segredo');
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const como = (c: typeof a, role: string) => (quem.atual = { tenantId: c.id, userId: c.user, role });

  it('só dono e administrador, com o Flow configurado e a clínica ligada', async () => {
    como(a, 'OWNER');
    for (const name of ['FLOW_URL', 'FLOW_CONNECTOR_KEY', 'FLOW_SIGNING_SECRET']) vi.stubEnv(name, '');
    expect(await centralAccess()).toBeNull(); // sem as variáveis
    ligado();
    expect(await centralAccess()).toEqual({
      tenantId: a.id,
      accountId: `acc_alfa_${suffix}`,
      person: { ref: a.user, name: 'Dona alfa' },
    });
    como(a, 'ADMIN');
    expect(await centralAccess()).not.toBeNull();
    for (const role of ['RECEPTIONIST', 'PROFESSIONAL']) {
      como(a, role);
      expect(await centralAccess()).toBeNull();
    }
    como(b, 'OWNER'); // sem ligação
    expect(await centralAccess()).toBeNull();
  });

  it('clínica sem o módulo da agenda não tem central', async () => {
    ligado();
    como(a, 'OWNER');
    await prisma.subscription.update({ where: { tenantId: a.id }, data: { clinicEnabled: false } });
    expect(await centralAccess()).toBeNull();
    await prisma.subscription.update({ where: { tenantId: a.id }, data: { clinicEnabled: true } });
  });

  it('nomes só da própria clínica', async () => {
    const nomes = await nomesDe(a.id, [
      { args: { pacienteId: a.paciente, profissionalId: a.pro, procedimentoId: a.proc } },
      { args: { agendamentoId: a.ag } },
      { args: { pacienteId: b.paciente, agendamentoId: b.ag, profissionalId: b.pro } },
    ]);
    expect([...nomes.pacientes]).toEqual([[a.paciente, 'Joana alfa']]);
    expect([...nomes.profissionais]).toEqual([[a.pro, 'Dra alfa']]);
    expect([...nomes.procedimentos]).toEqual([[a.proc, 'Limpeza']]);
    expect([...nomes.agendamentos.keys()]).toEqual([a.ag]);
  });

  it('decidir manda a pessoa e tira o pedido da faixa', async () => {
    await prisma.flowApproval.create({ data: { tenantId: a.id, approvalId: apr, expiresAt: new Date('2099-01-01') } });
    const fetch = ligado();
    como(a, 'OWNER');
    expect(await decidir(apr, 'approve', '  ')).toEqual({ ok: true });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ person: { ref: a.user, name: 'Dona alfa' } });
    const linha = await prisma.flowApproval.findFirst({ where: { tenantId: a.id, approvalId: apr } });
    expect(linha?.resolvedAt).not.toBeNull();
  });

  it('recepção não decide nem pausa, e o Flow nem é chamado', async () => {
    const fetch = ligado();
    como(a, 'RECEPTIONIST');
    expect(await decidir(apr, 'approve', '')).toMatchObject({ ok: false });
    expect(await mudarAgente(`agt_${'d'.repeat(32)}`, 'disabled')).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('pedido malformado do navegador não vira decisão', async () => {
    const fetch = ligado();
    como(a, 'OWNER');
    expect(await decidir(apr, 'talvez' as never, '')).toMatchObject({ ok: false });
    expect(await decidir(apr, 'approve', 42 as never)).toMatchObject({ ok: false });
    expect(await mudarAgente(`agt_${'d'.repeat(32)}`, 'apagar' as never)).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('recusa do Flow volta em português', async () => {
    ligado(409, { error: { code: 'approval_not_pending', message: 'x' } });
    como(a, 'OWNER');
    expect(await decidir(apr, 'reject', 'não')).toEqual({ ok: false, erro: 'Esse pedido já foi decidido.' });
  });
});
