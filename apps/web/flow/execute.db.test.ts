import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('conector do Flow: ferramentas (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { execute } = await import('./execute');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  async function clinica(nome: string, ativa = true) {
    const t = await prisma.tenant.create({
      data: {
        clerkOrgId: `flow_${nome}_${suffix}`,
        name: nome,
        slug: `flow-${nome}-${suffix}`,
        settings: { agenda: { allowOverlap: true, defaultDurationMinutes: 30 } },
      },
    });
    await prisma.subscription.create({
      data: ativa
        ? { tenantId: t.id, tier: 'PROFISSIONAL', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') }
        : {
            tenantId: t.id,
            tier: 'PROFISSIONAL',
            status: 'CANCELLED',
            currentPeriodEnd: new Date('2000-01-01'),
            cancelledAt: new Date('2000-01-01'),
          },
    });
    const pro = await prisma.professional.create({ data: { tenantId: t.id, name: `Dra ${nome}` } });
    // 2099-01-05 é segunda-feira.
    await prisma.professionalSchedule.create({
      data: { professionalId: pro.id, dayOfWeek: 1, startTime: '08:00', endTime: '18:00', lunchStart: '12:00', lunchEnd: '13:00' },
    });
    const paciente = await prisma.patient.create({
      data: { tenantId: t.id, name: `Joana ${nome}`, controlNumber: 1, phoneEncrypted: 'segredo' },
    });
    return { id: t.id, pro: pro.id, paciente: paciente.id };
  }

  const a = await clinica('alfa');
  const b = await clinica('beta');
  const parada = await clinica('parada', false);
  const gama = await clinica('gama');
  const gama_extra: Awaited<ReturnType<typeof clinica>>[] = [];

  afterAll(async () => {
    for (const { id, pro } of [a, b, parada, gama, ...gama_extra]) {
      await prisma.flowExecution.deleteMany({ where: { tenantId: id } });
      await prisma.blockedSlot.deleteMany({ where: { tenantId: id } });
      await prisma.scheduleException.deleteMany({ where: { tenantId: id } });
      await prisma.holiday.deleteMany({ where: { tenantId: id } });
      await prisma.appointment.deleteMany({ where: { tenantId: id } });
      await prisma.professionalSchedule.deleteMany({ where: { professional: { tenantId: id } } });
      await prisma.patient.deleteMany({ where: { tenantId: id } });
      await prisma.procedure.deleteMany({ where: { tenantId: id } });
      await prisma.professional.deleteMany({ where: { tenantId: id } });
      await prisma.clinicUnit.deleteMany({ where: { tenantId: id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: id } });
      await prisma.subscription.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.delete({ where: { id } });
    }
  });

  let n = 0;
  const novo = () => `act_${suffix}_${n++}`;
  const run = (c: { id: string }, tool: string, args: Record<string, string>, actionId = novo()) =>
    execute(c.id, tool, args, actionId);
  const marcar = (hora: string, extra: Record<string, string> = {}) => ({
    pacienteId: a.paciente,
    profissionalId: a.pro,
    data: '2099-01-05',
    hora,
    ...extra,
  });
  const codigo = (r: Awaited<ReturnType<typeof execute>>) => (r.ok ? 'ok' : r.error.code);
  const idDe = (r: Awaited<ReturnType<typeof execute>>) => (r.ok ? (r.data as { id: string }).id : '');

  it('leituras só enxergam a própria clínica e não entregam dado sensível', async () => {
    const r = await run(a, 'buscar_paciente', { nome: 'joana' });
    expect(r).toEqual({ ok: true, data: { pacientes: [{ id: a.paciente, nome: 'Joana alfa', numero: 1 }] } });
    expect(JSON.stringify(r)).not.toContain('segredo');
    const pros = await run(a, 'listar_profissionais', {});
    expect(JSON.stringify(pros)).toContain('Dra alfa');
    expect(JSON.stringify(pros)).not.toContain('Dra beta');
    expect(codigo(await run(a, 'horarios_livres', { profissionalId: b.pro, data: '2099-01-05' }))).toBe('not_found');
  });

  it('marca, e o horário deixa de ser oferecido', async () => {
    const antes = await run(a, 'horarios_livres', { profissionalId: a.pro, data: '2099-01-05' });
    expect(antes.ok && (antes.data as { horarios: string[] }).horarios).toContain('09:00');
    const r = await run(a, 'criar_agendamento', marcar('09:00'));
    expect(r.ok && r.summary).toBe('Agendamento criado para 05/01 às 09:00');
    const criado = await prisma.appointment.findUnique({ where: { id: idDe(r) } });
    expect(criado?.startTime.toISOString()).toBe('2099-01-05T09:00:00.000Z');
    expect(criado?.createdById).toBeNull();
    const depois = await run(a, 'horarios_livres', { profissionalId: a.pro, data: '2099-01-05' });
    const horarios = depois.ok ? (depois.data as { horarios: string[] }).horarios : [];
    expect(horarios).not.toContain('09:00');
    expect(horarios).not.toContain('12:00');
  });

  it('recusa encaixe, bloqueio, fora do expediente, almoço, passado e outra clínica', async () => {
    // A clínica permite encaixe na tela; o agente não.
    expect(codigo(await run(a, 'criar_agendamento', marcar('09:00')))).toBe('slot_taken');
    await prisma.blockedSlot.create({
      data: { tenantId: a.id, professionalId: a.pro, startTime: new Date('2099-01-05T15:00:00Z'), endTime: new Date('2099-01-05T16:00:00Z') },
    });
    expect(codigo(await run(a, 'criar_agendamento', marcar('15:00')))).toBe('blocked_slot');
    expect(codigo(await run(a, 'criar_agendamento', marcar('07:00')))).toBe('outside_hours');
    expect(codigo(await run(a, 'criar_agendamento', marcar('12:30')))).toBe('outside_hours');
    expect(codigo(await run(a, 'criar_agendamento', marcar('09:00', { data: '2000-01-03' })))).toBe('past_time');
    expect(codigo(await run(a, 'criar_agendamento', marcar('10:00', { pacienteId: b.paciente })))).toBe('not_found');
    expect(codigo(await run(b, 'cancelar_agendamento', { agendamentoId: 'qualquer' }))).toBe('not_found');
  });

  it('a mesma actionId cria um agendamento só e responde igual', async () => {
    const actionId = novo();
    const primeira = await run(a, 'criar_agendamento', marcar('10:00'), actionId);
    const [segunda, terceira] = await Promise.all([
      run(a, 'criar_agendamento', marcar('10:00'), actionId),
      run(a, 'criar_agendamento', marcar('10:00'), actionId),
    ]);
    expect(segunda).toEqual(primeira);
    expect(terceira).toEqual(primeira);
    const total = await prisma.appointment.count({ where: { tenantId: a.id, startTime: new Date('2099-01-05T10:00:00Z') } });
    expect(total).toBe(1);
    expect(codigo(await run(b, 'criar_agendamento', marcar('10:00'), actionId))).toBe('not_found');
  });

  it('duas ações ao mesmo tempo no mesmo horário: uma entra', async () => {
    const resultados = await Promise.all([
      run(a, 'criar_agendamento', marcar('11:00')),
      run(a, 'criar_agendamento', marcar('11:00')),
    ]);
    expect(resultados.map(codigo).sort()).toEqual(['ok', 'slot_taken']);
  });

  it('remarca, confirma e cancela; cancelado não volta', async () => {
    const id = idDe(await run(a, 'criar_agendamento', marcar('14:00')));
    expect(codigo(await run(a, 'remarcar_agendamento', { agendamentoId: id, data: '2099-01-05', hora: '14:30' }))).toBe('ok');
    expect((await prisma.appointment.findUnique({ where: { id } }))?.status).toBe('SCHEDULED');
    expect(codigo(await run(a, 'confirmar_agendamento', { agendamentoId: id }))).toBe('ok');
    expect(codigo(await run(a, 'cancelar_agendamento', { agendamentoId: id, motivo: 'pediu' }))).toBe('ok');
    const final = await prisma.appointment.findUnique({ where: { id } });
    expect([final?.status, final?.cancelReason]).toEqual(['CANCELLED', 'pediu']);
    expect(codigo(await run(a, 'confirmar_agendamento', { agendamentoId: id }))).toBe('invalid_state');
  });

  it('assinatura com pendência não grava, mas ainda lê', async () => {
    const args = { pacienteId: parada.paciente, profissionalId: parada.pro, data: '2099-01-05', hora: '09:00' };
    expect(codigo(await run(parada, 'criar_agendamento', args))).toBe('subscription_blocked');
    expect(codigo(await run(parada, 'listar_profissionais', {}))).toBe('ok');
  });

  it('remarca agendamento antigo sem unidade numa clínica com duas unidades', async () => {
    await run(a, 'listar_profissionais', {}); // garante a unidade principal
    const principal = await prisma.clinicUnit.findFirst({ where: { tenantId: a.id } });
    await prisma.clinicUnit.create({ data: { tenantId: a.id, name: 'Filial', order: 1 } });
    const antigo = await prisma.appointment.create({
      data: {
        tenantId: a.id,
        patientId: a.paciente,
        professionalId: a.pro,
        unitId: null,
        startTime: new Date('2099-01-05T16:00:00Z'),
        endTime: new Date('2099-01-05T16:30:00Z'),
      },
    });
    const r = await run(a, 'remarcar_agendamento', { agendamentoId: antigo.id, data: '2099-01-05', hora: '16:30' });
    expect([codigo(r), principal !== null]).toEqual(['ok', true]);
  });

  it('clínica sem o módulo da agenda não lê nem grava', async () => {
    await prisma.subscription.update({ where: { tenantId: b.id }, data: { clinicEnabled: false, crmEnabled: true } });
    expect(codigo(await run(b, 'listar_profissionais', {}))).toBe('not_enabled');
    const args = { pacienteId: b.paciente, profissionalId: b.pro, data: '2099-01-05', hora: '09:00' };
    expect(codigo(await run(b, 'criar_agendamento', args))).toBe('not_enabled');
    expect(await prisma.appointment.count({ where: { tenantId: b.id } })).toBe(0);
  });

  it('agenda do dia: quem vem, em ordem, sem cancelado, de outro dia ou de outra clínica', async () => {
    const limpeza = await prisma.procedure.create({
      data: { tenantId: a.id, name: 'Limpeza', basePrice: 150, durationMinutes: 45 },
    });
    const em = (c: typeof a, hora: string, extra: object = {}, dia = '2099-01-12') =>
      prisma.appointment.create({
        data: {
          tenantId: c.id,
          patientId: c.paciente,
          professionalId: c.pro,
          startTime: new Date(`${dia}T${hora}:00Z`),
          endTime: new Date(`${dia}T${hora.slice(0, 2)}:45:00Z`),
          ...extra,
        },
      });
    const tarde = await em(a, '14:00');
    const cedo = await em(a, '09:00', { procedureId: limpeza.id, status: 'CONFIRMED', notes: 'anotacao' });
    await em(a, '10:00', { status: 'CANCELLED' });
    await em(a, '09:00', {}, '2099-01-13');
    await em(b, '09:00');

    const r = await run(a, 'agenda_do_dia', { data: '2099-01-12' });
    const comum = { paciente: { id: a.paciente, nome: 'Joana alfa' }, profissional: 'Dra alfa' };
    expect(r).toEqual({
      ok: true,
      data: {
        data: '2099-01-12',
        agendamentos: [
          { id: cedo.id, hora: '09:00', fim: '09:45', ...comum, procedimento: 'Limpeza', situacao: 'CONFIRMED' },
          { id: tarde.id, hora: '14:00', fim: '14:45', ...comum, procedimento: null, situacao: 'SCHEDULED' },
        ],
        cortado: false,
      },
    });
    const deOutro = await run(a, 'agenda_do_dia', { data: '2099-01-12', profissionalId: b.pro });
    expect(codigo(deOutro)).toBe('not_found');
    expect(codigo(await run(a, 'agenda_do_dia', { data: '2099-02-30' }))).toBe('not_found');
  });

  it('lista os procedimentos ativos da clínica, sem preço', async () => {
    const novoProc = (tenantId: string, name: string, extra: object = {}) =>
      prisma.procedure.create({ data: { tenantId, name, basePrice: 99, durationMinutes: 20, ...extra } });
    const ativo = await novoProc(gama.id, 'Avaliação');
    await novoProc(a.id, 'De outra clínica');
    await novoProc(gama.id, 'Desativado', { active: false });
    await novoProc(gama.id, 'Apagado', { deletedAt: new Date() });

    const r = await run(gama, 'listar_procedimentos', {});
    expect(r).toEqual({ ok: true, data: { procedimentos: [{ id: ativo.id, nome: 'Avaliação', duracaoMinutos: 20 }] } });
  });

  // Um teste anterior deu à clínica uma segunda unidade: aqui ela é sempre informada.
  const principal = async () => {
    const units = await prisma.clinicUnit.findMany({ where: { tenantId: a.id, active: true }, orderBy: { createdAt: 'asc' } });
    return units[0].id;
  };
  const horariosDe = async (data: string) => {
    const r = await run(a, 'horarios_livres', { profissionalId: a.pro, data, unidadeId: await principal() });
    if (!r.ok) throw new Error(r.error.code); // erro não pode passar por "nenhum horário"
    return (r.data as { horarios: string[] }).horarios;
  };
  const em = async (data: string) => marcar('09:00', { data, unidadeId: await principal() });

  it('folga marcada na escala por dia não é oferecida nem aceita', async () => {
    // 2099-01-19 é segunda, dia de expediente no horário de sempre.
    await prisma.scheduleException.create({
      data: { tenantId: a.id, professionalId: a.pro, date: new Date('2099-01-19T00:00:00Z'), kind: 'OFF' },
    });
    expect(await horariosDe('2099-01-19')).toEqual([]);
    expect(codigo(await run(a, 'criar_agendamento', await em('2099-01-19')))).toBe('outside_hours');
  });

  it('feriado com bloqueio ligado: o agente não marca nem remarca para ele', async () => {
    vi.stubEnv('PACIENTE_AGENDA', 'todos');
    await prisma.holiday.create({ data: { tenantId: a.id, date: new Date('2099-01-26T00:00:00Z'), name: 'Dia da clínica' } });
    const antes = await run(a, 'criar_agendamento', await em('2099-02-02'));
    expect(codigo(antes)).toBe('ok');

    // Sem a clínica pedir o bloqueio, o feriado é só um aviso na tela.
    expect(await horariosDe('2099-01-26')).toContain('09:00');
    await prisma.tenant.update({
      where: { id: a.id },
      data: { settings: { agenda: { allowOverlap: true, defaultDurationMinutes: 30, blockHolidays: true } } },
    });
    expect(await horariosDe('2099-01-26')).toEqual([]);
    expect(codigo(await run(a, 'criar_agendamento', await em('2099-01-26')))).toBe('holiday');
    const remarcar = { agendamentoId: idDe(antes), data: '2099-01-26', hora: '10:00' };
    expect(codigo(await run(a, 'remarcar_agendamento', remarcar))).toBe('holiday');
    vi.unstubAllEnvs();
  });

  it('horários livres de vários dias e de todos os profissionais numa consulta só', async () => {
    const clinicaH = await clinica('horas');
    gama_extra.push(clinicaH);
    const segundo = await prisma.professional.create({ data: { tenantId: clinicaH.id, name: 'Dr Segundo' } });
    await prisma.professionalSchedule.create({
      data: { professionalId: segundo.id, dayOfWeek: 2, startTime: '09:00', endTime: '10:00' },
    });
    type Dias = { dias: { data: string; diaDaSemana: string; profissional: string; livre: string[] }[]; duracaoMinutos: number };
    const pedir = async (args: Record<string, string>) => {
      const r = await run(clinicaH, 'horarios_livres', args);
      if (!r.ok) throw new Error(r.error.code);
      return r.data as Dias;
    };

    // Segunda e terça de 2099-03-02 em diante: a "Dra" atende segunda; o segundo, terça.
    const semana = await pedir({ data: '2099-03-02', ate: '2099-03-03' });
    expect(semana.dias.map((d) => [d.data, d.profissional])).toEqual([
      ['2099-03-02', 'Dra horas'],
      ['2099-03-03', 'Dr Segundo'],
    ]);
    // Faixas, não uma lista de horários: o modelo resumia mal as listas longas.
    expect(semana.dias[1]).toMatchObject({ diaDaSemana: 'terça', livre: ['09:00 às 10:00'] });
    expect(semana.dias[0].livre).toEqual(['08:00 às 12:00', '13:00 às 18:00']);

    const so = await pedir({ data: '2099-03-02', ate: '2099-03-08', profissionalId: segundo.id });
    expect(so.dias.map((d) => d.data)).toEqual(['2099-03-03']);

    // Um dia e um profissional: a resposta de sempre.
    const um = await run(clinicaH, 'horarios_livres', { data: '2099-03-03', profissionalId: segundo.id });
    expect(um.ok && um.data).toEqual({ horarios: ['09:00', '09:30'], duracaoMinutos: 30 });

    for (const ruim of [{ data: '2099-03-02', ate: '2099-03-01' }, { data: '2099-03-02', ate: '2099-03-20' }]) {
      expect(codigo(await run(clinicaH, 'horarios_livres', ruim))).toBe('not_found');
    }
  });

  it('ferramenta desconhecida não executa nada', async () => {
    expect(codigo(await run(a, 'apagar_tudo', {}))).toBe('not_found');
    expect(codigo(await run(a, 'constructor', {}))).toBe('not_found');
  });
});
