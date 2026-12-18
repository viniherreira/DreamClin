import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
/** Cada chamada vem de um IP diferente: o limite por IP não entra no caminho. */
let ip = 0;
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers({ 'x-forwarded-for': `203.0.113.${(ip++ % 250) + 1}` }) }));
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }));

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const agradecer = vi.fn(async (_tenantId: string, _patientId: string, _link: string): Promise<{ success: boolean; error?: string }> => ({ success: true }));
vi.mock('@/lib/whatsapp', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp')>()),
  dispatchReferralThanks: agradecer,
  dispatchAppointmentConfirmation: async () => ({ success: false, error: 'teste' }),
}));

/**
 * Controle de indicação (F5): quem indicou vem do cadastro, do agendamento pelo
 * link ou do CRM; a etapa só anda para a frente; a recompensa é manual e o
 * crédito entra na carteira; nada atravessa de uma clínica para outra.
 */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('controle de indicação (banco)', async () => {
  const { prisma, encrypt, getTenantClient } = await import('@clinicaiq/db');
  const { confirmReferral, dismissReferral, rewardReferral, undoReward, saveRewardRule, patientReferralLink, thankReferrer, referralReportAction } = await import('./actions');
  const { createPatient, updatePatient } = await import('../pacientes/actions');
  const { loadReferrals, linkOwner } = await import('@/lib/referrals-server');
  const { bookOnline, getFreeSlots } = await import('@/app/agendar/[slug]/actions');
  const { leaveContact } = await import('@/app/indicacao/[token]/actions');
  const { linkPatient } = await import('@/crm/leads');
  const { ensureDefaultPipeline } = await import('@/crm/pipeline');
  const { exportPatientData, anonymizePatient } = await import('@/lib/patient-lgpd');
  const { clinicToday } = await import('@/lib/tz');
  const { addDays, dayToDate } = await import('@/lib/financeiro/dates');

  const hoje = clinicToday();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const cifra = (fone: string, tenantId: string) => encrypt(fone, process.env.ENCRYPTION_MASTER_KEY!, tenantId);
  let seq = 0;

  const clinica = async (nome: string) => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `in_${nome}_${suffix}`, name: `IN ${nome}`, slug: `in-${nome}-${suffix}`, settings: { onlineBooking: { enabled: true } } } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true } });
    const pessoa = async (role: 'OWNER' | 'RECEPTIONIST') => {
      const clerkUserId = `user_in_${nome}_${role}_${suffix}`;
      await prisma.user.create({ data: { tenantId, clerkUserId, name: `${role} ${nome}`, email: `in-${nome}-${role}-${suffix}@teste.local`.toLowerCase(), role } });
      return clerkUserId;
    };
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    await prisma.professionalSchedule.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ professionalId: prof.id, dayOfWeek, startTime: '08:00', endTime: '18:00' })) });
    const origem = await prisma.patientOrigin.create({ data: { tenantId, name: 'Indicação' } });
    const ana = await prisma.patient.create({ data: { tenantId, controlNumber: 1, name: 'Ana Prado', phoneEncrypted: cifra('11987650000', tenantId), lgpdConsentAt: new Date() } });
    await ensureDefaultPipeline(getTenantClient(tenantId), tenantId);
    return { tenantId, slug: tenant.slug, dono: await pessoa('OWNER'), recepcao: await pessoa('RECEPTIONIST'), prof, origem, ana };
  };
  const a = await clinica('a');
  const b = await clinica('b');

  afterAll(async () => {
    for (const { tenantId } of [a, b]) {
      const t = { tenantId };
      await prisma.referralReward.deleteMany({ where: t });
      await prisma.referral.deleteMany({ where: t });
      await prisma.walletEntry.deleteMany({ where: t });
      await prisma.payment.deleteMany({ where: t });
      await prisma.quote.deleteMany({ where: t });
      await prisma.leadTagOnLead.deleteMany({ where: t });
      await prisma.leadTag.deleteMany({ where: t });
      await prisma.leadActivity.deleteMany({ where: t });
      await prisma.stageAutomation.deleteMany({ where: t });
      await prisma.lead.deleteMany({ where: t });
      await prisma.lostReason.deleteMany({ where: t });
      await prisma.pipelineStage.deleteMany({ where: t });
      await prisma.pipeline.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.whatsAppMessage.deleteMany({ where: t });
      await prisma.appointment.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patientInsurance.deleteMany({ where: t });
      await prisma.patient.updateMany({ where: t, data: { referredById: null } });
      await prisma.patient.deleteMany({ where: t });
      await prisma.patientOrigin.deleteMany({ where: t });
      await prisma.professionalSchedule.deleteMany({ where: { professional: t } });
      await prisma.professional.deleteMany({ where: t });
      await prisma.clinicUnit.deleteMany({ where: t });
      await prisma.user.deleteMany({ where: t });
      await prisma.subscription.deleteMany({ where: t });
      await prisma.$executeRaw`DELETE FROM "rate_limits" WHERE "key" LIKE ${`%${tenantId}%`}`;
      await prisma.tenant.delete({ where: { id: tenantId } });
    }
  }, 60_000);

  beforeEach(() => {
    logado = a.recepcao;
    agradecer.mockClear();
    agradecer.mockResolvedValue({ success: true });
  });

  const form = (campos: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ phone: `1198765${String(1000 + seq++)}`, birthDate: '1990-05-10', lgpdConsent: 'on', ...campos })) fd.set(k, v);
    return fd;
  };
  const cadastra = async (campos: Record<string, string>) => {
    const r = await createPatient(null, form(campos));
    if (!r.success) throw new Error(JSON.stringify(r));
    return r.patientId!;
  };
  const indicada = async (nome = 'Bia Sousa') => {
    const patientId = await cadastra({ name: nome, originId: a.origem.id, referredById: a.ana.id });
    const r = await prisma.referral.findFirstOrThrow({ where: { tenantId: a.tenantId, patientId } });
    return { patientId, id: r.id };
  };
  const ver = async (id: string) => (await loadReferrals(a.tenantId, { where: { id }, showMoney: true }))[0];
  const horario = (patientId: string, dia: string, status: 'SCHEDULED' | 'ATTENDED' | 'CANCELLED') =>
    prisma.appointment.create({ data: { tenantId: a.tenantId, patientId, professionalId: a.prof.id, startTime: new Date(`${dia}T14:00:00Z`), endTime: new Date(`${dia}T15:00:00Z`), status } });
  const orcamento = (patientId: string, status: 'SENT' | 'ACCEPTED', acceptedAt: Date | null) =>
    prisma.quote.create({ data: { tenantId: a.tenantId, number: 900 + seq++, publicToken: `in-${suffix}-${seq}`, validUntil: dayToDate(addDays(hoje, 30)), patientId, professionalId: a.prof.id, status, subtotal: 1500, total: 1500, acceptedAt } });
  const pagou = (patientId: string, amount: number) => prisma.payment.create({ data: { tenantId: a.tenantId, patientId, amount } });
  const link = async () => {
    const r = await patientReferralLink(a.ana.id);
    if (!r.ok) throw new Error(r.message);
    return r.data.url.split('/').pop()!;
  };
  const livre = async (c: typeof a) => {
    for (let i = 2; i < 20; i++) {
      const date = addDays(hoje, i);
      const time = (await getFreeSlots(c.slug, c.prof.id, null, date))[0];
      if (time) return { date, time };
    }
    throw new Error('sem horário livre');
  };
  const saldo = async () => Number((await prisma.walletEntry.aggregate({ where: { tenantId: a.tenantId, patientId: a.ana.id }, _sum: { amount: true } }))._sum.amount ?? 0);

  it('cadastro por indicação pede quem indicou: paciente da clínica ou um nome', async () => {
    const sem = await createPatient(null, form({ name: 'Sem dizer quem', originId: a.origem.id }));
    expect(sem).toMatchObject({ success: false, errors: { referredById: [expect.stringMatching(/quem indicou|que indicou/)] } });
    expect(await createPatient(null, form({ name: 'De outra clínica', originId: a.origem.id, referredById: b.ana.id }))).toMatchObject({ success: false });

    const { id } = await indicada();
    expect(await ver(id)).toMatchObject({ referrer: 'Ana Prado', person: 'Bia Sousa', stage: 'RECEIVED', viaLink: false });

    const livre = await cadastra({ name: 'Caio Melo', originId: a.origem.id, referredBy: 'Padaria da esquina' });
    const r = await prisma.referral.findFirstOrThrow({ where: { tenantId: a.tenantId, patientId: livre } });
    expect(r).toMatchObject({ referrerId: null, referrerName: 'Padaria da esquina' });
  });

  it('corrigir o cadastro corrige a indicação; tirar quem indicou tira do quadro', async () => {
    const { patientId, id } = await indicada('Duda Reis');
    const fone = { phone: '11987651999' };
    expect(await updatePatient(patientId, null, form({ name: 'Duda Reis', ...fone, referredBy: 'Uma vizinha' }))).toMatchObject({ success: true });
    expect(await ver(id)).toMatchObject({ referrerId: null, referrer: 'Uma vizinha' });
    expect(await updatePatient(patientId, null, form({ name: 'Duda Reis', ...fone }))).toMatchObject({ success: true });
    expect(await ver(id)).toBeUndefined();
    expect(await updatePatient(patientId, null, form({ name: 'Duda Reis', ...fone, referredById: a.ana.id }))).toMatchObject({ success: true });
    expect(await ver(id)).toMatchObject({ referrer: 'Ana Prado' });
  });

  it('a etapa anda sozinha, só para a frente, e nunca chega em Recompensada sem a recepção', async () => {
    const { patientId, id } = await indicada('Eva Lins');
    const h = await horario(patientId, addDays(hoje, -10), 'ATTENDED');
    expect((await ver(id))!.stage).toBe('SCHEDULED');
    const q = await orcamento(patientId, 'ACCEPTED', new Date(Date.now() - 5 * 86_400_000));
    // A avaliação foi antes de aprovar: ainda não é tratamento.
    expect((await ver(id))!.stage).toBe('APPROVED');
    await pagou(patientId, 300);
    expect((await ver(id))!).toMatchObject({ stage: 'TREATMENT', approvedCents: 150_000, receivedCents: 30_000 });
    await horario(patientId, addDays(hoje, -2), 'ATTENDED');
    expect((await ver(id))!.stage).toBe('CONFIRMED');

    // Desfazer tudo não faz a indicação voltar.
    await prisma.payment.deleteMany({ where: { tenantId: a.tenantId, patientId } });
    await prisma.quote.update({ where: { id: q.id }, data: { status: 'SENT', acceptedAt: null } });
    await prisma.appointment.update({ where: { id: h.id }, data: { status: 'CANCELLED' } });
    expect((await ver(id))!.stage).toBe('CONFIRMED');
    expect(await confirmReferral(id)).toMatchObject({ ok: false });
  });

  it('recompensa em crédito entra uma vez só na carteira de quem indicou, e o dono pode desfazer', async () => {
    const { id } = await indicada('Fábio Dias');
    const antes = await saldo();
    expect(await rewardReferral(id, { type: 'WALLET', amountCents: null, note: null })).toMatchObject({ ok: false });
    const dupla = await Promise.all([1, 2].map(() => rewardReferral(id, { type: 'WALLET', amountCents: 10_000, note: null })));
    expect(dupla.filter((r) => r.ok)).toHaveLength(1);
    expect(await saldo()).toBe(antes + 100);
    expect(await ver(id)).toMatchObject({ stage: 'REWARDED', reward: { type: 'WALLET', amountCents: 10_000 } });
    expect(await dismissReferral(id)).toMatchObject({ ok: false });

    expect(await undoReward(id)).toMatchObject({ ok: false });
    logado = a.dono;
    expect(await undoReward(id)).toMatchObject({ ok: true });
    expect(await undoReward(id)).toMatchObject({ ok: false });
    expect(await saldo()).toBe(antes);
    expect((await ver(id))!.stage).toBe('CONFIRMED');
  });

  it('quem indicou sem ser paciente não ganha crédito, mas pode ganhar brinde', async () => {
    const patientId = await cadastra({ name: 'Gil Nunes', referredBy: 'Porteiro' });
    const { id } = await prisma.referral.findFirstOrThrow({ where: { tenantId: a.tenantId, patientId } });
    expect(await rewardReferral(id, { type: 'WALLET', amountCents: 5_000, note: null })).toMatchObject({ ok: false, message: expect.stringMatching(/não é paciente/) });
    expect(await rewardReferral(id, { type: 'GIFT', amountCents: null, note: 'Caneca' })).toMatchObject({ ok: true });
  });

  it('a recompensa padrão não apaga as outras configurações', async () => {
    const regra = { type: 'WALLET' as const, amountCents: 10_000, note: null };
    expect(await saveRewardRule({ ...regra, amountCents: null })).toMatchObject({ ok: false });
    expect(await saveRewardRule(regra)).toMatchObject({ ok: true });
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } })).settings).toMatchObject({ referral: regra, onlineBooking: { enabled: true } });
    expect(await saveRewardRule(null)).toMatchObject({ ok: true });
  });

  it('pelo link, o horário marcado já traz quem indicou; abrir não grava nada', async () => {
    const token = await link();
    expect(await link()).toBe(token);
    const total = await prisma.referral.count({ where: { tenantId: a.tenantId } });
    expect(await linkOwner(token)).toMatchObject({ tenantId: a.tenantId, firstName: 'Ana', slug: a.slug });
    expect(await linkOwner('x'.repeat(43))).toBeNull();
    expect(await prisma.referral.count({ where: { tenantId: a.tenantId } })).toBe(total);

    const marca = async (name: string, phone: string) => {
      const r = await bookOnline(a.slug, { professionalId: a.prof.id, procedureId: null, ...(await livre(a)), name, phone, consent: true, referral: token });
      if (!r.ok) throw new Error(r.message);
    };
    await marca('Helena Costa', '11987652001');
    const nova = await prisma.referral.findFirstOrThrow({ where: { tenantId: a.tenantId, patient: { name: 'Helena Costa' } }, include: { patient: true } });
    expect(nova).toMatchObject({ referrerId: a.ana.id, source: 'LINK', patient: { referredById: a.ana.id, originId: a.origem.id } });
    expect((await ver(nova.id))!.stage).toBe('SCHEDULED');

    // A própria Ana abre o link dela, e quem já era paciente também não vira indicação.
    const antes = await prisma.referral.count({ where: { tenantId: a.tenantId } });
    await marca('Ana P', '11987650000');
    await marca('Helena Costa', '11987652001');
    expect(await prisma.referral.count({ where: { tenantId: a.tenantId } })).toBe(antes);
  });

  it('o link de uma clínica não vale no agendamento da outra', async () => {
    const token = await link();
    expect(await bookOnline(b.slug, { professionalId: b.prof.id, procedureId: null, ...(await livre(b)), name: 'Igor Paz', phone: '11987652002', consent: true, referral: token })).toMatchObject({ ok: true });
    expect(await prisma.referral.count({ where: { tenantId: b.tenantId } })).toBe(0);
  });

  it('pelo CRM: o contato vira lead com a indicação, que segue para a ficha sem duplicar', async () => {
    const token = await link();
    const contato = (name: string, phone: string) => leaveContact({ token, name, phone, consent: true });
    expect(await contato('Joana Reis', '(11) 98765-3001')).toEqual({ ok: true });
    expect(await contato('Joana Reis', '(11) 98765-3001')).toEqual({ ok: true });
    const leads = await prisma.lead.findMany({ where: { tenantId: a.tenantId, name: 'Joana Reis' }, include: { referral: true } });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'INDICACAO', referral: { referrerId: a.ana.id, source: 'LINK' } });
    const id = leads[0]!.referral!.id;
    expect(await ver(id)).toMatchObject({ person: 'Joana Reis', stage: 'RECEIVED', patientId: null });
    expect(await rewardReferral(id, { type: 'DISCOUNT', amountCents: null, note: null })).toMatchObject({ ok: false });

    const db = getTenantClient(a.tenantId);
    const ator = { tenantId: a.tenantId, userId: null };
    // Cadastro sem dizer quem indicou: a indicação do link passa para a ficha.
    const joana = await cadastra({ name: 'Joana Reis', phone: '11987653001' });
    expect(await linkPatient(db, ator, leads[0]!.id, joana, 'converted')).toEqual({ ok: true });
    expect(await ver(id)).toMatchObject({ patientId: joana });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: joana } })).referredById).toBe(a.ana.id);

    // Cadastro já com quem indicou preenchido: fica uma só, marcada como vinda do link.
    await contato('Kátia Luz', '(11) 98765-3002');
    const lead = await prisma.lead.findFirstOrThrow({ where: { tenantId: a.tenantId, name: 'Kátia Luz' } });
    const katia = await cadastra({ name: 'Kátia Luz', phone: '11987653002', originId: a.origem.id, referredById: a.ana.id });
    await linkPatient(db, ator, lead.id, katia, 'converted');
    const dela = (await loadReferrals(a.tenantId, { showMoney: false })).filter((r) => r.person === 'Kátia Luz');
    expect(dela).toHaveLength(1);
    expect(dela[0]).toMatchObject({ patientId: katia, viaLink: true });
  });

  it('agradece uma vez só; se o WhatsApp recusar, dá para tentar de novo', async () => {
    await indicada('Léo Braga');
    agradecer.mockResolvedValueOnce({ success: false, error: 'referral-unavailable' });
    expect(await thankReferrer(a.ana.id)).toMatchObject({ ok: false, message: expect.stringMatching(/Aguardando a Meta/) });
    const dupla = await Promise.all([thankReferrer(a.ana.id), thankReferrer(a.ana.id)]);
    expect(dupla.filter((r) => r.ok)).toHaveLength(1);
    expect(agradecer).toHaveBeenCalledTimes(2);
    expect(agradecer.mock.calls[1]).toEqual([a.tenantId, a.ana.id, expect.stringMatching(/\/indicacao\/[\w-]{43}$/)]);
  });

  it('relatório esconde valor de quem não vê o financeiro e conta o período', async () => {
    logado = a.dono;
    const r = await referralReportAction(addDays(hoje, -1), hoje);
    expect(r.ok && r.data.total).toBeGreaterThan(3);
    expect(r.ok && r.data.ranking[0]).toMatchObject({ referrer: 'Ana Prado' });
    expect(await referralReportAction(hoje, addDays(hoje, -1))).toMatchObject({ ok: false });
    const antigo = await referralReportAction(addDays(hoje, -60), addDays(hoje, -40));
    expect(antigo.ok && antigo.data.total).toBe(0);
    const semValor = await loadReferrals(a.tenantId, { showMoney: false });
    expect(semValor.every((x) => x.approvedCents === null && x.receivedCents === null)).toBe(true);
  });

  it('uma clínica não mexe na indicação da outra', async () => {
    const { id } = await indicada('Mila Torres');
    logado = b.dono;
    expect(await confirmReferral(id)).toMatchObject({ ok: false });
    expect(await dismissReferral(id)).toMatchObject({ ok: false });
    expect(await rewardReferral(id, { type: 'DISCOUNT', amountCents: null, note: null })).toMatchObject({ ok: false });
    expect(await undoReward(id)).toMatchObject({ ok: false });
    expect(await thankReferrer(a.ana.id)).toMatchObject({ ok: false });
    expect(await patientReferralLink(a.ana.id)).toMatchObject({ ok: false });
    expect(await loadReferrals(b.tenantId, { showMoney: true })).toEqual([]);
    expect(agradecer).not.toHaveBeenCalled();
  });

  it('conta em só leitura vê o quadro e não grava nada, nem a etapa', async () => {
    const { patientId, id } = await indicada('Nico Alves');
    await horario(patientId, addDays(hoje, 4), 'SCHEDULED');
    const token = await link();
    vi.stubEnv('INDICACAO', 'todos');
    await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
    try {
      expect((await ver(id))!.stage).toBe('SCHEDULED');
      expect((await prisma.referral.findUniqueOrThrow({ where: { id } })).stage).toBe('RECEIVED');
      expect(await confirmReferral(id)).toMatchObject({ ok: false });
      expect(await rewardReferral(id, { type: 'DISCOUNT', amountCents: null, note: null })).toMatchObject({ ok: false });
      expect(await patientReferralLink(a.ana.id)).toMatchObject({ ok: false });
      expect(await leaveContact({ token, name: 'Otto Lima', phone: '(11) 98765-3009', consent: true })).toMatchObject({ ok: false });
      expect(await prisma.lead.count({ where: { tenantId: a.tenantId, name: 'Otto Lima' } })).toBe(0);
    } finally {
      await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
      vi.unstubAllEnvs();
    }
    expect(await dismissReferral(id)).toMatchObject({ ok: true });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).referredById).toBeNull();
  });

  it('LGPD: a exportação diz quem indicou e quantas pessoas trouxe; anonimizar apaga nomes e o link', async () => {
    const patientId = await cadastra({ name: 'Pia Rocha', referredBy: 'Tia Vera' });
    const { id } = await prisma.referral.findFirstOrThrow({ where: { tenantId: a.tenantId, patientId } });
    await rewardReferral(id, { type: 'GIFT', amountCents: null, note: 'Flores para a Vera' });
    await patientReferralLink(patientId);
    expect(JSON.stringify(await exportPatientData(a.tenantId, patientId))).toContain('Tia Vera');
    const dela = JSON.stringify(await exportPatientData(a.tenantId, a.ana.id));
    expect(dela).toContain('indicacoesFeitas');
    expect(dela).not.toContain('Mila Torres');
    logado = a.dono;
    const dono = await prisma.user.findFirstOrThrow({ where: { tenantId: a.tenantId, role: 'OWNER' } });
    expect(await anonymizePatient(a.tenantId, dono.id, patientId)).toMatchObject({ ok: true });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).referralToken).toBeNull();
    expect(await prisma.referral.findUniqueOrThrow({ where: { id }, include: { reward: true } })).toMatchObject({ referrerName: null, reward: { note: null } });
  });
});
