import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
const depois: (() => Promise<unknown> | unknown)[] = [];
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (fn: () => unknown) => depois.push(fn),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '10.9.8.7' }), cookies: async () => ({ get: () => undefined }) }));
let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

/**
 * Pacotes de sessões e retornos por procedimento (F3): aprovar cria o pacote,
 * atender gasta uma sessão, faltar não, e o financeiro não cobra a sessão de novo.
 */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('pacotes de sessões (banco)', async () => {
  const { prisma, encrypt, getTenantClient } = await import('@clinicaiq/db');
  const { acceptQuote, createQuote, deleteQuote, reopenQuote } = await import('./actions');
  const { acceptPublicQuote } = await import('../../orcamento/[token]/actions');
  const { createAppointment, updateAppointmentStatus } = await import('../agenda/actions');
  const { patientQuoteItems } = await import('../agenda/finance-actions');
  const { addManualSession, removeManualSession, updatePackageExpiry } = await import('../pacientes/[id]/package-actions');
  const { loadPackageSection } = await import('../pacientes/[id]/package-data');
  const { getFunil } = await import('../retorno/actions');
  const { loadPackages } = await import('@/lib/packages-server');
  const { attachPackageTx, refreshBillingTx } = await import('@/fin/billing-sync');
  const { NEW_CLINIC_PRIVACY } = await import('@/lib/privacy-settings');
  const { clinicToday } = await import('@/lib/tz');
  const { addDays, dayToDate } = await import('@/lib/financeiro/dates');

  const hoje = clinicToday();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = async (nome: string, segment: 'ESTETICA' | 'ODONTOLOGIA') => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `pk_${nome}_${suffix}`, name: `PK ${nome}`, slug: `pk-${nome}-${suffix}`, segment, settings: { privacy: { ...NEW_CLINIC_PRIVACY } } } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true } });
    const dono = `user_pk_${nome}_${suffix}`;
    await prisma.user.create({ data: { tenantId, clerkUserId: dono, name: `Dono ${nome}`, email: `pk-${nome}-${suffix}@teste.local`, role: 'OWNER' } });
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    const laser = await prisma.procedure.create({ data: { tenantId, name: 'Laser', basePrice: 200, durationMinutes: 30 } });
    return { tenantId, dono, prof, laser };
  };
  const a = await clinica('a', 'ESTETICA');
  const b = await clinica('b', 'ESTETICA');
  const odonto = await clinica('odonto', 'ODONTOLOGIA');
  type Clinica = typeof a;
  let num = 0;
  const novoPaciente = (c: Clinica = a) =>
    prisma.patient.create({ data: { tenantId: c.tenantId, controlNumber: ++num, name: `Paciente ${num}`, phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, c.tenantId), lgpdConsentAt: new Date() } });

  afterAll(async () => {
    for (const { tenantId } of [a, b, odonto]) {
      const t = { tenantId };
      await prisma.packageSession.deleteMany({ where: t });
      await prisma.patientPackage.deleteMany({ where: t });
      await prisma.financialTitleAllocation.deleteMany({ where: t });
      await prisma.financialTitle.deleteMany({ where: t });
      await prisma.appointmentItem.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.appointment.deleteMany({ where: t });
      await prisma.quoteItem.deleteMany({ where: { quote: t } });
      await prisma.quote.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patient.deleteMany({ where: t });
      await prisma.professional.deleteMany({ where: t });
      await prisma.procedure.deleteMany({ where: t });
      await prisma.finPaymentMethodFee.deleteMany({ where: t });
      await prisma.finPaymentMethod.deleteMany({ where: t });
      await prisma.financialCategory.deleteMany({ where: { ...t, parentId: { not: null } } });
      await prisma.financialCategory.deleteMany({ where: t });
      await prisma.financialAccount.deleteMany({ where: t });
      await prisma.clinicUnit.deleteMany({ where: t });
      await prisma.user.deleteMany({ where: t });
      await prisma.subscription.deleteMany({ where: t });
      await prisma.tenant.delete({ where: { id: tenantId } });
    }
  }, 60_000);

  beforeEach(() => {
    logado = a.dono;
    depois.length = 0;
  });

  /** Orçamento com um pacote de laser de 10 sessões por R$ 1.500, feito pela tela. */
  const orcamento = async (patientId: string, c: Clinica = a, sessions = 10) => {
    const f = new FormData();
    f.set('patientId', patientId);
    f.set('professionalId', c.prof.id);
    f.set('validUntil', addDays(hoje, 30));
    f.set('discountType', 'PERCENT');
    f.set('discountValue', '0');
    f.set('items', JSON.stringify([{ procedureId: c.laser.id, name: `Laser, ${sessions} sessões`, description: '', unitPrice: 1500, quantity: 1, discountPercent: 0, packageSessions: sessions, packageValidityMonths: 12, packageIntervalDays: 30 }]));
    await createQuote({} as never, f).catch((e: unknown) => {
      // A tela redireciona para o orçamento criado.
      if (!String((e as { digest?: string }).digest ?? '').startsWith('NEXT_REDIRECT')) throw e;
    });
    return prisma.quote.findFirstOrThrow({ where: { tenantId: c.tenantId, patientId }, orderBy: { createdAt: 'desc' }, include: { items: true } });
  };
  const aprovado = async (patientId: string, c: Clinica = a) => {
    const q = await orcamento(patientId, c);
    const r = await acceptQuote(q.id);
    if (!r.ok) throw new Error(r.message);
    return q;
  };
  const pacote = async (patientId: string, c: Clinica = a) => (await loadPackages(getTenantClient(c.tenantId), c.tenantId, { patientId }))[0];
  let hora = 0;
  /** Agenda pela tela, sem dizer nada sobre o pacote. */
  const agenda = async (patientId: string, date = addDays(hoje, 1), extra: Record<string, unknown> = {}) => {
    hora += 1;
    const hh = String(7 + (hora % 12)).padStart(2, '0');
    const f = new FormData();
    for (const [k, v] of Object.entries({ patientId, professionalId: a.prof.id, procedureId: a.laser.id, date, startTime: `${hh}:00`, endTime: `${hh}:30`, type: 'PARTICULAR', status: 'SCHEDULED', notes: '' })) f.set(k, v);
    f.set('items', JSON.stringify([{ procedureId: a.laser.id, name: 'Laser', quantity: 1, unitPriceCents: 20000, discountCents: 0, quoteItemId: null, ...extra }]));
    const r = await createAppointment({} as never, f);
    if (!r?.success) throw new Error(JSON.stringify(r));
    return prisma.appointment.findFirstOrThrow({ where: { tenantId: a.tenantId, patientId }, orderBy: { createdAt: 'desc' }, include: { items: true } });
  };

  it('aprovar cria o pacote; atender gasta uma sessão, faltar não, e nada é cobrado de novo', async () => {
    const p = await novoPaciente();
    const q = await aprovado(p.id);
    expect(await pacote(p.id)).toMatchObject({ sessions: 10, sessionPriceCents: 15000, boughtOn: hoje, missConsumes: false });

    const titulosAntes = await prisma.financialTitle.count({ where: { tenantId: a.tenantId, patientId: p.id } });
    const s1 = await agenda(p.id);
    expect(s1.items[0].quoteItemId).toBe(q.items[0].id);
    expect((await pacote(p.id)).usage).toMatchObject({ scheduled: 1, attended: 0 });

    await updateAppointmentStatus(s1.id, 'ATTENDED');
    expect((await pacote(p.id)).usage).toMatchObject({ scheduled: 0, attended: 1 });
    const s2 = await agenda(p.id);
    await updateAppointmentStatus(s2.id, 'MISSED');
    expect((await pacote(p.id)).usage).toMatchObject({ scheduled: 0, attended: 1, missed: 0 });

    // O dinheiro é só o do orçamento: a sessão não criou conta nova.
    expect(await prisma.financialTitle.count({ where: { tenantId: a.tenantId, patientId: p.id, appointmentId: { not: null } } })).toBe(0);
    expect(await prisma.financialTitle.count({ where: { tenantId: a.tenantId, patientId: p.id } })).toBe(titulosAntes);
    expect((await patientQuoteItems(p.id, null))[0]).toMatchObject({ isPackage: true, remaining: 9, quantity: 10 });

    // Desfazer devolve a sessão.
    await updateAppointmentStatus(s1.id, 'SCHEDULED');
    expect((await pacote(p.id)).usage.attended).toBe(0);
  });

  it('"cobrar à parte" e pacote vencido não usam a sessão', async () => {
    const p = await novoPaciente();
    await aprovado(p.id);
    expect((await agenda(p.id, addDays(hoje, 2), { charge: true })).items[0].quoteItemId).toBeNull();
    const pk = await pacote(p.id);
    expect(await updatePackageExpiry(pk.id, addDays(hoje, 3))).toEqual({ ok: true });
    expect((await agenda(p.id, addDays(hoje, 4))).items[0].quoteItemId).toBeNull();
    expect((await agenda(p.id, addDays(hoje, 3))).items[0].quoteItemId).toBe(pk.quoteItemId);
  });

  it('com a regra "falta gasta sessão", o pacote vendido depois segue a regra', async () => {
    const t = await prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { settings: { ...(t.settings as object), aesthetic: { missConsumes: true, idleDays: 30 } } } });
    try {
      const p = await novoPaciente();
      await aprovado(p.id);
      const s = await agenda(p.id, addDays(hoje, 5));
      await updateAppointmentStatus(s.id, 'MISSED');
      expect((await pacote(p.id)).usage.missed).toBe(1);
    } finally {
      await prisma.tenant.update({ where: { id: a.tenantId }, data: { settings: t.settings as object } });
    }
  });

  it('as 10 sessões acabam: a 11ª sai cobrada e o lançado à mão conta', async () => {
    const p = await novoPaciente();
    await aprovado(p.id);
    const pk = await pacote(p.id);
    expect(await addManualSession(pk.id, { doneOn: hoje, quantity: 9, note: 'antes do sistema' })).toEqual({ ok: true });
    expect((await addManualSession(pk.id, { doneOn: hoje, quantity: 2 })).ok).toBe(false);
    expect((await addManualSession(pk.id, { doneOn: addDays(hoje, 1), quantity: 1 })).ok).toBe(false);
    expect((await agenda(p.id, addDays(hoje, 6))).items[0].quoteItemId).toBe(pk.quoteItemId);
    expect((await agenda(p.id, addDays(hoje, 7))).items[0].quoteItemId).toBeNull();
    const [tela] = await loadPackageSection(a.tenantId, p.id);
    expect(tela).toMatchObject({ done: 9, scheduled: 1, free: 0, remaining: 1 });
    expect(await removeManualSession(tela.manual[0].id)).toEqual({ ok: true });
    expect((await pacote(p.id)).usage.manual).toBe(0);
  });

  it('marcação sem itens (site, repetição) já nasce ligada ao pacote; sem pacote, não muda nada', async () => {
    const p = await novoPaciente();
    const marca = (dia: number) =>
      prisma.appointment.create({ data: { tenantId: a.tenantId, patientId: p.id, professionalId: a.prof.id, procedureId: a.laser.id, startTime: new Date(`${addDays(hoje, dia)}T20:00:00Z`), endTime: new Date(`${addDays(hoje, dia)}T20:30:00Z`) } });
    const antes = await marca(1);
    await attachPackageTx(getTenantClient(a.tenantId), a.tenantId, antes.id);
    expect(await prisma.appointmentItem.count({ where: { appointmentId: antes.id } })).toBe(0);
    await aprovado(p.id);
    const s = await marca(2);
    await attachPackageTx(getTenantClient(a.tenantId), a.tenantId, s.id);
    expect((await pacote(p.id)).usage.scheduled).toBe(1);
    expect(await refreshBillingTx(getTenantClient(a.tenantId), a.tenantId, s.id)).not.toBe('PENDING');
  });

  it('reabrir e excluir: livre enquanto ninguém usou, recusado depois; reaprovar volta a valer', async () => {
    const p = await novoPaciente();
    const q = await aprovado(p.id);
    expect((await reopenQuote(q.id)).ok).toBe(true);
    expect(await pacote(p.id)).toBeUndefined();
    expect((await acceptQuote(q.id)).ok).toBe(true);
    expect(await prisma.patientPackage.count({ where: { quoteId: q.id } })).toBe(1);
    await agenda(p.id, addDays(hoje, 8));
    expect((await reopenQuote(q.id)).ok).toBe(false);
    expect((await deleteQuote(q.id)).ok).toBe(false);
    expect(await pacote(p.id)).toBeDefined();
  });

  it('o paciente aprova pelo link e o pacote nasce igual', async () => {
    const p = await novoPaciente();
    const q = await orcamento(p.id);
    const token = `tok-${suffix}-${num}`;
    await prisma.quote.update({ where: { id: q.id }, data: { status: 'SENT', sentAt: new Date(), publicToken: token } });
    logado = null;
    const sentAt = (await prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).sentAt!.toISOString();
    const r = await acceptPublicQuote(token, sentAt);
    expect(r.ok).toBe(true);
    expect(await pacote(p.id)).toMatchObject({ sessions: 10 });
  });

  it('Retorno: vencido com saldo, parado e revisão aparecem com o motivo escrito', async () => {
    const [vencido, parado, revisao] = [await novoPaciente(), await novoPaciente(), await novoPaciente()];
    await aprovado(vencido.id);
    await aprovado(parado.id);
    await prisma.patientPackage.updateMany({ where: { patientId: vencido.id }, data: { expiresOn: dayToDate(addDays(hoje, -5)), boughtOn: dayToDate(addDays(hoje, -300)) } });
    await prisma.patientPackage.updateMany({ where: { patientId: parado.id }, data: { boughtOn: dayToDate(addDays(hoje, -40)) } });
    const toxina = await prisma.procedure.create({ data: { tenantId: a.tenantId, name: 'Toxina', basePrice: 900, durationMinutes: 30, reviewAfterDays: 15 } });
    await prisma.appointment.create({ data: { tenantId: a.tenantId, patientId: revisao.id, professionalId: a.prof.id, procedureId: toxina.id, status: 'ATTENDED', startTime: new Date(`${addDays(hoje, -15)}T13:00:00Z`), endTime: new Date(`${addDays(hoje, -15)}T13:30:00Z`) } });
    const f = await getFunil();
    const linha = (id: string) => [...f.fila, ...f.semHistorico].find((x) => x.pacienteId === id);
    expect(linha(vencido.id)).toMatchObject({ estagio: 'PACOTE', resumo: expect.stringContaining('venceu em') });
    expect(linha(parado.id)).toMatchObject({ estagio: 'PACOTE', resumo: expect.stringContaining('sem marcar') });
    expect(linha(revisao.id)).toMatchObject({ estagio: 'REVISAO', resumo: expect.stringContaining('Revisão da toxina') });
  });

  it('nada atravessa de uma clínica para outra, e a odonto não vende pacote', async () => {
    const p = await novoPaciente();
    await aprovado(p.id);
    const pk = await pacote(p.id);
    logado = b.dono;
    expect((await addManualSession(pk.id, { doneOn: hoje, quantity: 1 })).ok).toBe(false);
    expect((await updatePackageExpiry(pk.id, null)).ok).toBe(false);
    expect(await loadPackages(getTenantClient(b.tenantId), b.tenantId, { patientId: p.id })).toEqual([]);
    logado = odonto.dono;
    expect((await addManualSession(pk.id, { doneOn: hoje, quantity: 1 })).ok).toBe(false);
    const po = await novoPaciente(odonto);
    const q = await aprovado(po.id, odonto);
    expect(q.items[0].packageSessions).toBeNull();
    expect(await prisma.patientPackage.count({ where: { tenantId: odonto.tenantId } })).toBe(0);
  });

  it('conta em só leitura não grava', async () => {
    const p = await novoPaciente();
    await aprovado(p.id);
    const pk = await pacote(p.id);
    await prisma.subscription.update({ where: { tenantId: a.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
    vi.stubEnv('ESTETICA_FERRAMENTAS', 'todos');
    try {
      expect((await addManualSession(pk.id, { doneOn: hoje, quantity: 1 })).ok).toBe(false);
      expect((await updatePackageExpiry(pk.id, null)).ok).toBe(false);
    } finally {
      await prisma.subscription.update({ where: { tenantId: a.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
      vi.unstubAllEnvs();
    }
    expect((await pacote(p.id)).usage.manual).toBe(0);
  });
});
