import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
let ip = 0;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ 'x-forwarded-for': `203.0.113.${(ip++ % 250) + 1}` }),
}));
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('bloqueio por pendência: recepção, liberação e agendamento online (banco)', async () => {
  const { prisma, getTenantClient, encrypt } = await import('@clinicaiq/db');
  const agenda = await import('./actions');
  const debt = await import('../financeiro/debt-actions');
  const { listReleases, decideRelease } = await import('../financeiro/fin-actions');
  const { bookOnline } = await import('@/app/agendar/[slug]/actions');
  const { onlineBookingBlocked } = await import('@/fin/debt-block');
  const { setupFinance, categoryId } = await import('@/fin/setup');
  const { createTitles } = await import('@/fin/titles');
  const { addDays } = await import('@/lib/financeiro/dates');
  const { ONLINE_BLOCK_MESSAGE } = await import('@/lib/financeiro/debt-block');
  const { clinicToday } = await import('@/lib/tz');

  const chave = process.env.ENCRYPTION_MASTER_KEY!;
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const hoje = clinicToday();
  let n = 0;

  const clinica = async (nome: string) => {
    const t = await prisma.tenant.create({
      data: { clerkOrgId: `pen_${nome}_${suffix}`, name: `Pendência ${nome}`, slug: `pen-${nome}-${suffix}`, settings: { onlineBooking: { enabled: true } } },
    });
    await prisma.subscription.create({ data: { tenantId: t.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') } });
    await setupFinance(t.id);
    const pessoa = (papel: 'OWNER' | 'RECEPTIONIST' | 'PROFESSIONAL') =>
      prisma.user.create({ data: { tenantId: t.id, clerkUserId: `pen_${nome}_${papel}_${suffix}`, name: papel, email: `pen-${nome}-${papel}-${suffix}@teste.local`, role: papel } });
    const dono = await pessoa('OWNER');
    return {
      t,
      dono,
      rec: await pessoa('RECEPTIONIST'),
      dra: await pessoa('PROFESSIONAL'),
      prof: await prisma.professional.create({ data: { tenantId: t.id, name: 'Dra. Teste', schedules: { create: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: '08:00', endTime: '18:00' })) } } }),
      paciente: (name: string, fone = '11988881000') => prisma.patient.create({ data: { tenantId: t.id, controlNumber: ++n, name, phoneEncrypted: encrypt(fone, chave, t.id) } }),
      conta: async (patientId: string, amountCents: number, due: string) => {
        const r = await createTitles(
          { tenantId: t.id, userId: dono.id, db: getTenantClient(t.id) },
          { direction: 'RECEIVABLE', categoryId: categoryId(t.id, 'procedimentos_particulares'), issueDate: hoje, dueDate: due as never, amountCents, patientId },
        );
        if (!r.ok) throw new Error(r.message);
      },
      regras: (debtBlock: object) => prisma.tenant.update({ where: { id: t.id }, data: { settings: { onlineBooking: { enabled: true }, finance: { debtBlock } } } }),
    };
  };
  const a = await clinica('a');
  const b = await clinica('b');
  const devedor = await a.paciente('Devedor');
  await a.conta(devedor.id, 30_000, addDays(hoje, -40));
  const emDia = await a.paciente('Em Dia');
  const como = (u: { clerkUserId: string | null }) => void (logado = u.clerkUserId);

  let minuto = 7 * 60;
  const agendar = (patientId: string, extra: Record<string, string> = {}) => {
    const h = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const fd = new FormData();
    const campos = { patientId, professionalId: a.prof.id, date: hoje, startTime: h(minuto), endTime: h(minuto + 15), type: 'PARTICULAR', status: 'SCHEDULED', ...extra };
    for (const [k, v] of Object.entries(campos)) fd.set(k, v);
    minuto += 15;
    return agenda.createAppointment(null, fd);
  };
  const quantos = () => prisma.appointment.count({ where: { tenantId: a.t.id } });

  beforeEach(() => {
    vi.stubEnv('FINANCEIRO_COMPLETO', 'todos');
    vi.stubEnv('BLOQUEIO_INADIMPLENCIA', 'todos');
  });
  afterEach(() => void vi.unstubAllEnvs());
  afterAll(async () => {
    for (const { t } of [a, b]) {
      const w = { tenantId: t.id };
      await prisma.financialRelease.deleteMany({ where: w });
      await prisma.patientDocument.deleteMany({ where: w });
      await prisma.documentTemplate.deleteMany({ where: w });
      await prisma.financialTitle.deleteMany({ where: w });
      await prisma.appointmentItem.deleteMany({ where: w });
      await prisma.whatsAppMessage.deleteMany({ where: w });
      await prisma.appointmentReschedule.deleteMany({ where: w });
      await prisma.appointment.deleteMany({ where: w });
      await prisma.finPaymentMethodFee.deleteMany({ where: w });
      await prisma.finPaymentMethod.deleteMany({ where: w });
      await prisma.financialCategory.deleteMany({ where: { ...w, parentId: { not: null } } });
      await prisma.financialCategory.deleteMany({ where: w });
      await prisma.financialAccount.deleteMany({ where: w });
      await prisma.auditLog.deleteMany({ where: w });
      await prisma.professional.deleteMany({ where: w });
      await prisma.patient.deleteMany({ where: w });
      await prisma.user.deleteMany({ where: w });
      await prisma.subscription.deleteMany({ where: w });
      await prisma.clinicUnit.deleteMany({ where: w });
      await prisma.$executeRaw`DELETE FROM "rate_limits" WHERE "key" LIKE ${`%${t.id}%`}`;
      await prisma.tenant.deleteMany({ where: { id: t.id } });
    }
  });

  const VENCIDA = (nivel: string) => ({ overdueLevel: nivel, overdueDays: 30 });

  it('sem regra, quem deve agenda normalmente; quem está em dia nunca é parado', async () => {
    como(a.rec);
    await a.regras(VENCIDA('OFF'));
    expect(await agendar(devedor.id)).toMatchObject({ success: true });
    await a.regras(VENCIDA('BLOCK'));
    expect((await agendar(emDia.id)).success).toBe(true);
    // Vencida há 40 dias não passa de "mais de 60".
    await a.regras({ overdueLevel: 'BLOCK', overdueDays: 60 });
    expect((await agendar(devedor.id)).success).toBe(true);
  });

  it('com a chave desligada, a regra salva não faz nada', async () => {
    vi.stubEnv('BLOQUEIO_INADIMPLENCIA', '');
    como(a.rec);
    await a.regras(VENCIDA('BLOCK'));
    expect((await agendar(devedor.id)).success).toBe(true);
    expect(await debt.patientPendencyAction(devedor.id)).toBeNull();
  });

  it('avisar: só agenda com a confirmação marcada, e fica na auditoria', async () => {
    como(a.rec);
    await a.regras(VENCIDA('WARN'));
    const antes = await quantos();
    const sem = await agendar(devedor.id);
    expect(sem.success === false && sem.message).toContain('Agendar mesmo assim');
    expect(await quantos()).toBe(antes);
    const com = await agendar(devedor.id, { pendencyOk: '1' });
    expect(com.success).toBe(true);
    if (!com.success) return;
    expect(await prisma.auditLog.count({ where: { tenantId: a.t.id, action: 'BOOKED_WITH_PENDENCY', entityId: com.appointmentId } })).toBe(1);
  });

  it('bloquear: nem o dono, nem confirmando', async () => {
    await a.regras(VENCIDA('BLOCK'));
    for (const quem of [a.rec, a.dono]) {
      como(quem);
      expect((await agendar(devedor.id, { pendencyOk: '1' })).success).toBe(false);
    }
  });

  it('liberação: a recepção pede, o dono libera, vale para um agendamento só e para aquele paciente', async () => {
    await a.regras(VENCIDA('RELEASE'));
    como(a.rec);
    expect((await agendar(devedor.id, { pendencyOk: '1' })).success).toBe(false);
    const pedido = await debt.requestBookingRelease(devedor.id);
    expect(pedido.ok).toBe(true);
    // Pedir de novo devolve o mesmo pedido.
    expect(await debt.requestBookingRelease(devedor.id)).toEqual(pedido);
    expect((await agendar(devedor.id)).success).toBe(false);

    como(a.dono);
    const lista = await listReleases();
    const linha = lista!.find((r) => pedido.ok && r.id === pedido.data.id)!;
    expect(linha).toMatchObject({ kind: 'BOOKING', party: 'Devedor' });
    expect(linha.reasons[0]).toContain('Conta vencida há 40 dias');
    expect((await decideRelease(linha.id, true)).ok).toBe(true);

    como(a.rec);
    expect((await debt.patientPendencyAction(devedor.id))?.release?.status).toBe('APPROVED');
    const outro = await a.paciente('Outro Devedor');
    await a.conta(outro.id, 1000, addDays(hoje, -50));
    expect((await agendar(outro.id)).success).toBe(false);
    expect((await agendar(devedor.id)).success).toBe(true);
    expect((await agendar(devedor.id)).success).toBe(false);

    // Quem libera não precisa pedir: só confirma.
    como(a.dono);
    expect((await agendar(devedor.id)).success).toBe(false);
    expect((await agendar(devedor.id, { pendencyOk: '1' })).success).toBe(true);
  });

  it('editar sem trocar o paciente não passa pela regra; trocar passa', async () => {
    como(a.rec);
    await a.regras(VENCIDA('BLOCK'));
    const r = await agendar(emDia.id);
    if (!r.success) throw new Error(r.message);
    const editar = (patientId: string) => {
      const fd = new FormData();
      const campos = { patientId, professionalId: a.prof.id, date: hoje, startTime: '22:00', endTime: '22:15', type: 'PARTICULAR', status: 'SCHEDULED' };
      for (const [k, v] of Object.entries(campos)) fd.set(k, v);
      return agenda.updateAppointment(r.appointmentId, null, fd);
    };
    expect(await editar(emDia.id)).toMatchObject({ success: true });
    const trocado = await editar(devedor.id);
    expect(trocado.success === false && trocado.message).toContain('pendência');
    expect((await prisma.appointment.findFirst({ where: { id: r.appointmentId } }))?.patientId).toBe(emDia.id);
  });

  it('documento: vale o mais novo de cada modelo, e documento do prontuário nunca vira regra', async () => {
    como(a.rec);
    const modelo = (name: string, kind: string) => prisma.documentTemplate.create({ data: { tenantId: a.t.id, name, kind, body: 'Texto' } as never });
    const contrato = await modelo('Contrato', 'FREE');
    const atestado = await modelo('Atestado', 'CERTIFICATE');
    await a.regras({ documentLevel: 'BLOCK', documentTemplateIds: [contrato.id, atestado.id] });
    const p = await a.paciente('Sem Contrato');
    expect((await agendar(p.id)).success).toBe(true);
    const doc = (templateId: string, title: string) =>
      prisma.patientDocument.create({ data: { tenantId: a.t.id, patientId: p.id, templateId, title, kind: 'FREE', body: 'x', createdById: a.dono.id } as never });
    await doc(atestado.id, 'Atestado');
    expect((await agendar(p.id)).success).toBe(true);
    await doc(contrato.id, 'Contrato');
    expect((await debt.patientPendencyAction(p.id))?.items).toEqual(['Falta assinar: Contrato']);
    expect((await agendar(p.id)).success).toBe(false);
  });

  it('o profissional só sabe que há pendência, sem valores nem selo', async () => {
    await a.regras(VENCIDA('WARN'));
    como(a.dra);
    expect(await debt.patientPendencyAction(devedor.id)).toMatchObject({ need: 'CONFIRM', items: [], badge: null });
    expect(await debt.patientDebtDetail(devedor.id)).toBeNull();
    como(a.rec);
    expect((await debt.patientPendencyAction(devedor.id))?.badge).toEqual({ tone: 'red', label: 'Vencido há 40 dias' });
    expect((await debt.patientDebtDetail(devedor.id))?.titles).toMatchObject([{ openCents: 30_000, daysLate: 40 }]);
  });

  it('outra clínica não enxerga nem pede nada do paciente', async () => {
    await b.regras(VENCIDA('RELEASE'));
    como(b.rec);
    expect((await debt.patientPendencyAction(devedor.id))?.need).toBe('NOTHING');
    expect((await debt.patientDebtDetail(devedor.id))?.titles).toEqual([]);
    expect(await debt.requestBookingRelease(devedor.id)).toEqual({ ok: false, message: 'Paciente não encontrado.' });
    expect(await onlineBookingBlocked(b.t.id, devedor.id)).toBe(false);
  });

  it('conta em só leitura não grava pedido de liberação', async () => {
    await a.regras(VENCIDA('RELEASE'));
    const outro = await a.paciente('Mais Um');
    await a.conta(outro.id, 1000, addDays(hoje, -50));
    await prisma.subscription.update({ where: { tenantId: a.t.id }, data: { status: 'SUSPENDED', currentPeriodEnd: new Date('2020-01-01') } });
    como(a.rec);
    const antes = await prisma.financialRelease.count({ where: { tenantId: a.t.id } });
    expect((await debt.requestBookingRelease(outro.id)).ok).toBe(false);
    expect(await prisma.financialRelease.count({ where: { tenantId: a.t.id } })).toBe(antes);
    await prisma.subscription.update({ where: { tenantId: a.t.id }, data: { status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') } });
  });

  it('online: avisar deixa marcar; liberação e bloqueio param com a frase neutra', async () => {
    for (const [nivel, para] of [['OFF', false], ['WARN', false], ['RELEASE', true], ['BLOCK', true]] as const) {
      await a.regras(VENCIDA(nivel));
      expect([nivel, await onlineBookingBlocked(a.t.id, devedor.id)]).toEqual([nivel, para]);
    }
    // Pelo formulário público, de ponta a ponta.
    const fone = '11977776655';
    const p = await a.paciente('Paciente Online', fone);
    await a.conta(p.id, 5000, addDays(hoje, -90));
    const pedir = async () => {
      for (let d = 1; d <= 10; d++) {
        for (const time of ['09:00', '10:00', '14:00']) {
          const r = await bookOnline(a.t.slug, { professionalId: a.prof.id, procedureId: null, date: addDays(hoje, d), time, name: 'Paciente Online', phone: fone, consent: true });
          if (r.ok || !r.message.includes('ocupado')) return r;
          await prisma.$executeRaw`DELETE FROM "rate_limits" WHERE "key" LIKE ${`%${a.t.id}%`}`;
        }
      }
      throw new Error('nenhum horário livre para o teste');
    };
    expect(await pedir()).toEqual({ ok: false, message: ONLINE_BLOCK_MESSAGE });
    expect(await prisma.appointment.count({ where: { patientId: p.id } })).toBe(0);
  });
});
