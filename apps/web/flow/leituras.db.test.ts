import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('conector do Flow: quem pergunta e as consultas novas', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { execute } = await import('./execute');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenants: string[] = [];

  async function clinica(nome: string, extra: object = {}) {
    const t = await prisma.tenant.create({
      data: { clerkOrgId: `lei_${nome}_${suffix}`, name: nome, slug: `lei-${nome}-${suffix}` },
    });
    tenants.push(t.id);
    await prisma.subscription.create({
      data: { tenantId: t.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), ...extra },
    });
    const user = (apelido: string, role: string, mais: object = {}) =>
      prisma.user.create({
        data: {
          tenantId: t.id,
          clerkUserId: `${apelido}_${nome}_${suffix}`,
          email: `${apelido}_${nome}@x.test`,
          name: apelido,
          role: role as never,
          ...mais,
        },
      });
    const dono = await user('dono', 'OWNER');
    const paciente = await prisma.patient.create({
      data: { tenantId: t.id, name: `Joana ${nome}`, controlNumber: 1, phoneEncrypted: 'x' },
    });
    return { id: t.id, dono: dono.id, paciente: paciente.id, user };
  }

  const a = await clinica('alfa');
  const b = await clinica('beta');
  // Em cortesia: financeiro completo ligado.
  const novo = await clinica('novo', { complimentary: true });

  afterAll(async () => {
    for (const tenantId of tenants) {
      const where = { where: { tenantId } };
      await prisma.chatMessage.deleteMany(where);
      await prisma.conversation.deleteMany(where);
      await prisma.lead.deleteMany(where);
      await prisma.pipelineStage.deleteMany(where);
      await prisma.pipeline.deleteMany(where);
      await prisma.financialTransaction.deleteMany(where);
      await prisma.financialTitle.deleteMany(where);
      await prisma.financialCategory.deleteMany(where);
      await prisma.payment.deleteMany(where);
      await prisma.quote.deleteMany(where);
      await prisma.patient.deleteMany(where);
      await prisma.user.deleteMany(where);
      await prisma.clinicUnit.deleteMany(where);
      await prisma.auditLog.deleteMany(where);
      await prisma.subscription.deleteMany(where);
      await prisma.tenant.delete({ where: { id: tenantId } });
    }
  });

  let n = 0;
  const run = (tenantId: string, tool: string, args: Record<string, unknown>, quem?: string) =>
    execute(tenantId, tool, args as Record<string, string>, `lei_${suffix}_${n++}`, quem);
  const codigo = (r: Awaited<ReturnType<typeof execute>>) => (r.ok ? 'ok' : r.error.code);
  const dados = <T>(r: Awaited<ReturnType<typeof execute>>) => {
    if (!r.ok) throw new Error(r.error.code);
    return r.data as T;
  };

  it('as consultas novas exigem saber quem pergunta, e ser gente da clínica', async () => {
    const periodo = { inicio: '2026-12-01', fim: '2026-12-31' };
    // Em cortesia a clínica tem os dois módulos: o que barra aqui é só a pessoa.
    for (const tool of ['faturamento', 'saldo_devedor', 'buscar_orcamentos', 'listar_leads']) {
      expect(codigo(await run(novo.id, tool, periodo))).toBe('person_required');
    }
    expect(codigo(await run(a.id, 'faturamento', periodo, b.dono))).toBe('forbidden');
    expect(codigo(await run(a.id, 'faturamento', periodo, 'nao-existe'))).toBe('forbidden');
    const saiu = await a.user('saiu', 'ADMIN', { active: false });
    expect(codigo(await run(a.id, 'faturamento', periodo, saiu.id))).toBe('forbidden');
    // Nas de agenda a pessoa é opcional, mas quando vem é conferida.
    expect(codigo(await run(a.id, 'listar_profissionais', {}))).toBe('ok');
    expect(codigo(await run(a.id, 'listar_profissionais', {}, b.dono))).toBe('forbidden');
    expect(codigo(await run(a.id, 'buscar_paciente', { nome: 'joana' }, a.dono))).toBe('ok');
  });

  it('cada leitura segue o módulo do plano: leads é do CRM, o resto é da agenda', async () => {
    const periodo = { inicio: '2026-12-01', fim: '2026-12-31' };
    const soCrm = await clinica('socrm', { clinicEnabled: false, crmEnabled: true });
    await prisma.user.update({ where: { id: soCrm.dono }, data: { crmSeat: true } });
    expect(codigo(await run(soCrm.id, 'listar_leads', {}, soCrm.dono))).toBe('ok');
    for (const tool of ['faturamento', 'saldo_devedor', 'buscar_orcamentos', 'agenda_do_dia']) {
      expect(codigo(await run(soCrm.id, tool, { ...periodo, data: '2026-12-01' }, soCrm.dono))).toBe('not_enabled');
    }
    const soAgenda = await clinica('soagenda');
    expect(codigo(await run(soAgenda.id, 'listar_leads', {}, soAgenda.dono))).toBe('not_enabled');
    expect(codigo(await run(soAgenda.id, 'saldo_devedor', {}, soAgenda.dono))).toBe('ok');
  });

  it('faturamento sem o financeiro completo: pagamentos do período, no relógio da clínica', async () => {
    const pagar = (tenantId: string, patientId: string, amount: number, paidAt: string, method = 'PIX') =>
      prisma.payment.create({ data: { tenantId, patientId, amount, paidAt: new Date(paidAt), method } });
    await pagar(a.id, a.paciente, 100, '2026-12-01T12:00:00Z');
    await pagar(a.id, a.paciente, 50, '2026-12-02T02:30:00Z', 'CASH'); // 01/12 às 23:30 em Brasília
    await pagar(a.id, a.paciente, 999, '2026-12-02T12:00:00Z');
    await pagar(b.id, b.paciente, 777, '2026-12-01T12:00:00Z');
    const r = dados<{ total: string; recebimentos: number; porForma: { total: string }[] }>(
      await run(a.id, 'faturamento', { inicio: '2026-12-01', fim: '2026-12-01' }, a.dono),
    );
    expect(r.total).toBe('R$ 150,00');
    expect(r.recebimentos).toBe(2);
    expect(r.porForma.map((f) => f.total)).toEqual(['R$ 100,00', 'R$ 50,00']);
    expect(codigo(await run(a.id, 'faturamento', { inicio: '2026-12-02', fim: '2026-12-01' }, a.dono))).toBe('not_found');
  });

  it('com o financeiro completo, os números vêm dos títulos e movimentos, como na tela', async () => {
    const categoria = await prisma.financialCategory.create({ data: { tenantId: novo.id, name: 'Serviços', direction: 'RECEIVABLE' } });
    const titulo = (code: number, amount: number, paidAmount: number, dueDate: string, status: string) =>
      prisma.financialTitle.create({
        data: {
          tenantId: novo.id, code, direction: 'RECEIVABLE', patientId: novo.paciente, categoryId: categoria.id,
          issueDate: new Date('2026-11-01'), dueDate: new Date(dueDate), competence: '2026-11',
          amount, paidAmount, status: status as never,
        },
      });
    await titulo(1, 300, 100, '2020-01-10', 'PARTIAL'); // vencido
    await titulo(2, 200, 0, '2099-01-10', 'OPEN');
    await titulo(3, 500, 500, '2020-01-10', 'PAID');
    await titulo(4, 900, 0, '2020-01-10', 'CANCELLED');
    const mov = (code: number, signedAmount: number, extra: object = {}) =>
      prisma.financialTransaction.create({
        data: {
          tenantId: novo.id, code, kind: 'RECEIPT', amount: signedAmount, signedAmount, methodKind: 'PIX',
          paidOn: new Date('2026-12-01'), competence: '2026-12', ...extra,
        },
      });
    await mov(1, 100);
    await mov(2, 40, { reversedAt: new Date() });

    const f = dados<{ total: string; recebimentos: number }>(
      await run(novo.id, 'faturamento', { inicio: '2026-12-01', fim: '2026-12-31' }, novo.dono),
    );
    expect(f).toMatchObject({ total: 'R$ 100,00', recebimentos: 1 });

    const s = dados<{ totalEmAberto: string; totalVencido: string; itens: unknown[] }>(
      await run(novo.id, 'saldo_devedor', {}, novo.dono),
    );
    expect(s.totalEmAberto).toBe('R$ 400,00');
    expect(s.totalVencido).toBe('R$ 200,00');
    expect(s.itens).toEqual([{ pacienteId: novo.paciente, paciente: 'Joana novo', emAberto: 'R$ 400,00', vencido: 'R$ 200,00' }]);
  });

  it('orçamentos por situação, e os parados há dias', async () => {
    const orcamento = (number: number, status: string, sentAt: string | null, total = 100, tenantId = a.id, patientId = a.paciente) =>
      prisma.quote.create({
        data: {
          tenantId, patientId, number, publicToken: `t_${suffix}_${tenantId}_${number}`, status: status as never,
          subtotal: total, total, validUntil: new Date('2099-01-01'), sentAt: sentAt ? new Date(sentAt) : null,
        },
      });
    await orcamento(1, 'SENT', '2020-01-01T12:00:00Z', 1000);
    await orcamento(2, 'SENT', new Date().toISOString(), 200);
    await orcamento(3, 'ACCEPTED', '2020-01-01T12:00:00Z', 300);
    await orcamento(4, 'SENT', '2020-01-01T12:00:00Z', 5000, b.id, b.paciente);

    const parados = dados<{ total: number; valor: string; itens: { numero: number; situacao: string; paciente: string }[] }>(
      await run(a.id, 'buscar_orcamentos', { situacao: 'enviado', paradosHaDias: 7 }, a.dono),
    );
    expect(parados.itens.map((o) => o.numero)).toEqual([1]);
    expect(parados.itens[0]).toMatchObject({ situacao: 'enviado', paciente: 'Joana alfa' });
    expect(parados.valor).toBe('R$ 1.000,00');
    const todos = dados<{ total: number }>(await run(a.id, 'buscar_orcamentos', {}, a.dono));
    expect(todos.total).toBe(3);
    expect(codigo(await run(a.id, 'buscar_orcamentos', { situacao: 'xyz' }, a.dono))).toBe('not_found');
  });

  it('orçamentos aprovados num período, pelo dia da aprovação no relógio da clínica', async () => {
    const aprovar = (number: number, acceptedAt: string) =>
      prisma.quote.updateMany({ where: { tenantId: a.id, number }, data: { status: 'ACCEPTED', acceptedAt: new Date(acceptedAt) } });
    await aprovar(3, '2026-12-01T02:00:00Z'); // 30/11 às 23:00 em Brasília
    await aprovar(1, '2026-12-01T15:00:00Z');
    const de = async (args: Record<string, unknown>) =>
      dados<{ valor: string; itens: { numero: number; aprovadoEm: string | null }[] }>(await run(a.id, 'buscar_orcamentos', args, a.dono));

    const dezembro = await de({ aprovadoDe: '2026-12-01', aprovadoAte: '2026-12-31' });
    expect(dezembro.itens.map((o) => [o.numero, o.aprovadoEm])).toEqual([[1, '2026-12-01']]);
    expect(dezembro.valor).toBe('R$ 1.000,00');
    const novembro = await de({ aprovadoDe: '2026-11-01', aprovadoAte: '2026-11-30' });
    expect(novembro.itens.map((o) => [o.numero, o.aprovadoEm])).toEqual([[3, '2026-11-30']]);
    for (const ruim of [{ aprovadoDe: '2026-12-01' }, { aprovadoDe: '2026-12-31', aprovadoAte: '2026-12-01' }]) {
      expect(codigo(await run(a.id, 'buscar_orcamentos', ruim, a.dono))).toBe('not_found');
    }
  });

  it('leads: só com o CRM e a vaga; quem só vê os dele não vê os dos outros; sem telefone', async () => {
    await prisma.subscription.update({ where: { tenantId: a.id }, data: { crmEnabled: true } });
    const semVaga = await a.user('semvaga', 'RECEPTIONIST');
    expect(codigo(await run(a.id, 'listar_leads', {}, semVaga.id))).toBe('forbidden');

    const dela = await a.user('atendente', 'RECEPTIONIST', { crmSeat: true, crmRole: 'AGENT_OWN' });
    const gestor = await a.user('gestor', 'OWNER', { crmSeat: true });
    const funil = await prisma.pipeline.create({ data: { tenantId: a.id, name: 'Captação' } });
    const etapa = await prisma.pipelineStage.create({
      data: { tenantId: a.id, pipelineId: funil.id, name: 'Novo', color: 'teal', order: 0 },
    });
    const lead = (name: string, assignedToId: string | null) =>
      prisma.lead.create({
        data: { tenantId: a.id, name, phoneEncrypted: 'segredo', phoneHash: `h_${name}`, stageId: etapa.id, assignedToId },
      });
    const meu = await lead('Lead Meu', dela.id);
    await lead('Lead Solto', null);
    await lead('Lead Alheio', gestor.id);
    const conversa = await prisma.conversation.create({
      data: { tenantId: a.id, leadId: meu.id, phoneEncrypted: 'segredo', phoneHash: 'h_c' },
    });
    await prisma.chatMessage.create({
      data: { tenantId: a.id, conversationId: conversa.id, direction: 'INBOUND', origin: 'CONTACT' as never, externalId: `m_${suffix}` },
    });

    const nomes = async (quem: string, args: Record<string, unknown> = {}) =>
      dados<{ itens: { nome: string }[] }>(await run(a.id, 'listar_leads', args, quem)).itens.map((l) => l.nome).sort();
    expect(await nomes(gestor.id)).toEqual(['Lead Alheio', 'Lead Meu', 'Lead Solto']);
    expect(await nomes(dela.id)).toEqual(['Lead Meu', 'Lead Solto']);
    expect(await nomes(gestor.id, { semResposta: true })).toEqual(['Lead Meu']);
    const saida = JSON.stringify(await run(a.id, 'listar_leads', {}, gestor.id));
    expect(saida).not.toContain('segredo');
    expect(saida).toContain('Novo');
  });
});
