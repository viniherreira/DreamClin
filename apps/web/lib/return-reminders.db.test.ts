import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

/** O aviso de retorno por procedimento: na data certa, uma vez só, e só para quem faz sentido. */
describe.skipIf(!process.env.DATABASE_URL)('aviso de retorno pelo WhatsApp (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { sealToken } = await import('./cloud-account');
  const { submitClinicTemplate } = await import('./clinic-templates-sync');
  const { DEFAULT_RETURN_TEXT } = await import('./clinic-templates');
  const { returnCandidates, returnTenants, sendReturnReminders } = await import('./return-reminders');
  const key = process.env.ENCRYPTION_MASTER_KEY!;
  const s = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const HOJE = '2026-12-16';

  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `rr_${s}`, name: 'Clínica Teste', slug: `rr-${s}`, segment: 'ESTETICA' } });
  const tenantId = tenant.id;
  const outra = await prisma.tenant.create({ data: { clerkOrgId: `rr2_${s}`, name: 'Outra', slug: `rr2-${s}` } });
  await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
  await prisma.whatsAppSession.create({ data: { tenantId, notifyReturn: true } });
  await prisma.whatsAppCloudAccount.create({ data: { tenantId, wabaId: `rw${Date.now()}`, phoneNumberId: `rp${Date.now()}`, accessTokenEncrypted: sealToken('token-falso', tenantId), active: true, status: 'CONNECTED' } });
  const prof = await prisma.professional.create({ data: { tenantId, name: 'Dra Teste' } });
  const toxina = await prisma.procedure.create({ data: { tenantId, name: 'Toxina', basePrice: 900, durationMinutes: 30, reviewAfterDays: 15, recurrenceIntervalDays: 120 } });
  const peeling = await prisma.procedure.create({ data: { tenantId, name: 'Peeling', basePrice: 300, durationMinutes: 30, recurrenceIntervalDays: 30 } });

  let n = 0;
  const paciente = (nome: string, extra: Record<string, unknown> = {}) =>
    prisma.patient.create({ data: { tenantId, controlNumber: ++n, name: nome, phoneEncrypted: encrypt(`1198${1_000_000 + n}`, key, tenantId), ...extra } });
  const atende = (patientId: string, dia: string, procedureId: string | null, status: 'ATTENDED' | 'SCHEDULED' | 'MISSED' | 'CANCELLED' = 'ATTENDED') =>
    prisma.appointment.create({ data: { tenantId, patientId, professionalId: prof.id, procedureId, startTime: new Date(`${dia}T14:00:00Z`), endTime: new Date(`${dia}T15:00:00Z`), status } });

  // 04/12 + 15 dias = 19/12; o aviso sai três dias antes, em 16/12.
  const ana = await paciente('Ana Souza');
  await atende(ana.id, '2026-12-04', toxina.id);
  // 18/08 + 120 dias = 16/12.
  const bia = await paciente('Bia Lima');
  await atende(bia.id, '2026-08-18', toxina.id);

  const foraDaLista = {
    semBaixa: await paciente('Sem Baixa'),
    faltou: await paciente('Faltou'),
    marcada: await paciente('Já Marcou'),
    voltou: await paciente('Já Voltou'),
    parou: await paciente('Não Quer', { whatsappOptOut: true }),
    antiga: await paciente('Antiga'),
    cedo: await paciente('Ainda Cedo'),
  };
  await atende(foraDaLista.semBaixa.id, '2026-12-04', toxina.id, 'SCHEDULED');
  await atende(foraDaLista.faltou.id, '2026-12-04', toxina.id, 'MISSED');
  await atende(foraDaLista.marcada.id, '2026-12-04', toxina.id);
  await atende(foraDaLista.marcada.id, '2026-12-20', toxina.id, 'SCHEDULED');
  await atende(foraDaLista.voltou.id, '2026-12-04', toxina.id);
  await atende(foraDaLista.voltou.id, '2026-12-10', null);
  await atende(foraDaLista.parou.id, '2026-12-04', toxina.id);
  await atende(foraDaLista.antiga.id, '2026-11-20', toxina.id);
  await atende(foraDaLista.cedo.id, '2026-12-05', toxina.id);

  let mandadas: { name: string; params: string[] }[] = [];
  beforeEach(() => {
    mandadas = [];
    let i = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const b = init?.body ? JSON.parse(String(init.body)) : null;
        if (url.includes('/message_templates')) return new Response(JSON.stringify({ id: `T${s}${++i}`, status: 'PENDING' }));
        if (url.includes('/messages')) {
          mandadas.push({ name: b.template?.name, params: b.template?.components?.[0]?.parameters?.map((p: { text: string }) => p.text) ?? [] });
          return new Response(JSON.stringify({ messages: [{ id: `wamid.${s}.${++i}.${Math.random()}` }] }));
        }
        return new Response('{}');
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    const t = { tenantId: { in: [tenantId, outra.id] } };
    await prisma.returnNotice.deleteMany({ where: t });
    await prisma.whatsAppMessage.deleteMany({ where: t });
    await prisma.messageTemplate.deleteMany({ where: t });
    await prisma.appointment.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
    await prisma.procedure.deleteMany({ where: t });
    await prisma.professional.deleteMany({ where: t });
    await prisma.whatsAppCloudAccount.deleteMany({ where: t });
    await prisma.whatsAppSession.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, outra.id] } } });
    await prisma.$disconnect();
  });

  const manda = () => sendReturnReminders(HOJE, Date.now() + 30_000);

  it('acha só quem compareceu, está na data e não tem horário marcado', async () => {
    const r = await returnCandidates(tenantId, HOJE);
    expect(r.map((c) => [c.patientId, c.reason, c.dueOn]).sort()).toEqual(
      [
        [ana.id, 'Revisão da toxina', '2026-12-19'],
        [bia.id, 'Hora de reaplicar a toxina', '2026-12-16'],
      ].sort(),
    );
    expect(await returnCandidates(outra.id, HOJE)).toEqual([]);
  });

  it('não sai nada enquanto a Meta não aprovar, nem com o aviso desligado ou a conta em só leitura', async () => {
    expect(await submitClinicTemplate(tenantId, 'RETURN', DEFAULT_RETURN_TEXT)).toEqual({ ok: true, submitted: true });
    expect(await returnTenants()).not.toContain(tenantId);
    await manda();
    expect(mandadas).toEqual([]);

    await prisma.messageTemplate.updateMany({ where: { tenantId, purpose: 'RETURN' }, data: { status: 'APPROVED' } });
    expect(await returnTenants()).toContain(tenantId);
    await prisma.whatsAppSession.update({ where: { tenantId }, data: { notifyReturn: false } });
    expect(await returnTenants()).not.toContain(tenantId);
    await prisma.whatsAppSession.update({ where: { tenantId }, data: { notifyReturn: true } });
    await prisma.subscription.update({ where: { tenantId }, data: { status: 'SUSPENDED', complimentary: false } });
    expect(await returnTenants()).not.toContain(tenantId);
    await prisma.subscription.update({ where: { tenantId }, data: { status: 'ACTIVE', complimentary: true } });
    expect(await prisma.returnNotice.count({ where: { tenantId } })).toBe(0);
  });

  it('manda uma vez só, mesmo com a rotina rodando de novo no dia e no dia seguinte', async () => {
    await manda();
    expect(mandadas.map((m) => m.params).sort()).toEqual([
      ['Ana', 'Clínica Teste', 'Revisão da toxina'],
      ['Bia', 'Clínica Teste', 'Hora de reaplicar a toxina'],
    ]);
    mandadas = [];
    await manda();
    await sendReturnReminders('2026-12-17', Date.now() + 30_000);
    // No dia seguinte só entra quem faz 15 dias na nova data.
    expect(mandadas.map((m) => m.params[0])).toEqual(['Ainda']);
    expect(await prisma.returnNotice.count({ where: { tenantId, sent: true } })).toBe(3);
  });

  it('dois motivos no mesmo dia viram uma mensagem só', async () => {
    const caio = await paciente('Caio Reis');
    await prisma.appointment.create({
      data: { tenantId, patientId: caio.id, professionalId: prof.id, procedureId: peeling.id, startTime: new Date('2026-11-16T10:00:00Z'), endTime: new Date('2026-11-16T11:00:00Z'), status: 'ATTENDED' },
    });
    await atende(caio.id, '2026-08-18', toxina.id);
    await manda();
    expect(mandadas.filter((m) => m.params[0] === 'Caio')).toHaveLength(1);
    expect(await prisma.returnNotice.count({ where: { tenantId, patientId: caio.id } })).toBe(2);
    mandadas = [];
    await manda();
    expect(mandadas).toEqual([]);
  });

  it('sem tempo, deixa para amanhã sem marcar como enviado', async () => {
    const dora = await paciente('Dora Alves');
    await atende(dora.id, '2026-12-04', toxina.id);
    expect(await sendReturnReminders(HOJE, Date.now() - 1)).toMatchObject({ sent: 0 });
    expect(await prisma.returnNotice.count({ where: { tenantId, patientId: dora.id } })).toBe(0);
    await sendReturnReminders('2026-12-17', Date.now() + 30_000);
    expect(mandadas.map((m) => m.params[0])).toContain('Dora');
  });
});
