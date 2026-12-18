import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => undefined,
}));

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }), clerkClient: async () => ({}) }));

/**
 * Tipo de clínica: na Estética as ações do odontograma recusam, o registro do
 * conselho é conferido, e trocar de tipo e voltar não perde nada.
 */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('tipo de clínica (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { changeClinicType } = await import('./clinic-actions');
  const { createProfessional, updateProfessional } = await import('./professional-actions');
  const ficha = await import('../pacientes/[id]/actions');
  const { createPlanFromOdontogram } = await import('../pacientes/[id]/profile-actions');
  const { planQuoteItems, treatmentPlanQuoteItems } = await import('../orcamentos/actions');
  const { exportPatientData } = await import('@/lib/patient-lgpd');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = async (nome: string) => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `tipo_${nome}_${suffix}`, name: `Tipo ${nome}`, slug: `tipo-${nome}-${suffix}` } });
    await prisma.subscription.create({
      data: { tenantId: tenant.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: nome === 'a' },
    });
    const pessoa = (role: 'OWNER' | 'ADMIN') =>
      prisma.user.create({ data: { tenantId: tenant.id, clerkUserId: `user_${role}_${nome}_${suffix}`, name: role, email: `${role}-${nome}-${suffix}@teste.local`, role } });
    const patient = await prisma.patient.create({
      data: { tenantId: tenant.id, controlNumber: 1, name: 'Paciente', phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenant.id), lgpdConsentAt: new Date() },
    });
    return { tenant, dono: await pessoa('OWNER'), admin: await pessoa('ADMIN'), patient };
  };
  const a = await clinica('a');
  const b = await clinica('b');
  const tipo = (id: string) => prisma.tenant.findUniqueOrThrow({ where: { id }, select: { segment: true } }).then((t) => t.segment);
  const marcar = () => ficha.addToothFindings(a.patient.id, { teeth: [11], kind: 'CROWN', surfaces: [], status: 'PLANNED' } as Parameters<typeof ficha.addToothFindings>[1]);
  const form = (v: Record<string, string>) => {
    const f = new FormData();
    for (const [k, x] of Object.entries({ name: 'Dra Ana', color: '#3B82F6', ...v })) f.set(k, x);
    return f;
  };

  beforeEach(() => {
    logado = a.dono.clerkUserId;
  });

  afterAll(async () => {
    for (const c of [a, b]) {
      const t = { tenantId: c.tenant.id };
      await prisma.treatmentPlanItem.deleteMany({ where: t });
      await prisma.treatmentPlan.deleteMany({ where: t });
      await prisma.toothFinding.deleteMany({ where: t });
      await prisma.evolution.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patient.deleteMany({ where: t });
      await prisma.professional.deleteMany({ where: t });
      await prisma.user.deleteMany({ where: t });
      await prisma.subscription.deleteMany({ where: t });
      await prisma.tenant.delete({ where: { id: c.tenant.id } });
    }
  });

  it('clínica nasce em Odontologia e marca dente como sempre', async () => {
    expect(await tipo(a.tenant.id)).toBe('ODONTOLOGIA');
    expect(await marcar()).toMatchObject({ ok: true });
    expect(await planQuoteItems(a.patient.id)).toHaveLength(1);
  });

  it('só o dono troca, e só onde a função está ligada', async () => {
    logado = a.admin.clerkUserId;
    expect(await changeClinicType('ESTETICA')).toMatchObject({ ok: false });
    logado = b.dono.clerkUserId;
    expect(await changeClinicType('ESTETICA')).toMatchObject({ ok: false });
    expect(await tipo(a.tenant.id)).toBe('ODONTOLOGIA');
    expect(await tipo(b.tenant.id)).toBe('ODONTOLOGIA');
  });

  it('na Estética nada de dente é gravado nem vai para o orçamento, e a troca fica no histórico', async () => {
    expect(await changeClinicType('ESTETICA')).toEqual({ ok: true });
    const antes = await prisma.toothFinding.findMany({ where: { tenantId: a.tenant.id } });

    expect(await marcar()).toMatchObject({ ok: false, message: 'Essa função é das clínicas de odontologia.' });
    expect(await ficha.updateToothFindings(a.patient.id, [antes[0].id], { status: 'DONE' } as Parameters<typeof ficha.updateToothFindings>[2])).toMatchObject({ ok: false });
    expect(await ficha.deleteToothFinding(a.patient.id, antes[0].id)).toMatchObject({ ok: false });
    expect(await createPlanFromOdontogram(a.patient.id)).toMatchObject({ ok: false });
    expect(await planQuoteItems(a.patient.id)).toEqual([]);
    expect(await prisma.toothFinding.findMany({ where: { tenantId: a.tenant.id } })).toEqual(antes);

    expect(await ficha.addEvolution(a.patient.id, { description: 'Limpeza de pele.', teeth: [11] })).toMatchObject({ ok: true });
    expect((await prisma.evolution.findFirstOrThrow({ where: { tenantId: a.tenant.id } })).teeth).toEqual([]);

    const log = await prisma.auditLog.findMany({ where: { tenantId: a.tenant.id, action: 'CLINIC_TYPE_CHANGED' } });
    expect(log.map((l) => l.metadata)).toEqual([{ from: 'ODONTOLOGIA', to: 'ESTETICA' }]);
    // A marcação guardada é do paciente: continua saindo no arquivo da LGPD.
    expect((await exportPatientData(a.tenant.id, a.patient.id))?.odontograma).toHaveLength(1);
  });

  it('o plano por itens vira orçamento, só com o que falta e só da própria clínica', async () => {
    const plano = await prisma.treatmentPlan.create({ data: { tenantId: a.tenant.id, patientId: a.patient.id, number: 1, name: 'Rosto' } });
    await prisma.treatmentPlanItem.createMany({
      data: [
        { tenantId: a.tenant.id, planId: plano.id, description: 'Toxina na testa', quantity: 2, priceCents: 45000, order: 1 },
        { tenantId: a.tenant.id, planId: plano.id, description: 'Limpeza de pele', quantity: 1, priceCents: 15000, order: 0, doneAt: new Date() },
      ],
    });
    expect(await treatmentPlanQuoteItems(a.patient.id, plano.id)).toMatchObject([{ name: 'Toxina na testa', quantity: 2, unitPrice: 450 }]);
    logado = b.dono.clerkUserId;
    expect(await treatmentPlanQuoteItems(a.patient.id, plano.id)).toEqual([]);
  });

  it('conselho: pede número e UF juntos, grava os três campos e mantém o registro antigo', async () => {
    expect(await createProfessional(null, form({ council: 'CRBM', councilNumber: '1234', councilUf: '' }))).toMatchObject({ success: false });
    expect(await createProfessional(null, form({ council: 'CRBM', councilNumber: '1234', councilUf: 'SP' }))).toMatchObject({ success: true });
    const p = await prisma.professional.findFirstOrThrow({ where: { tenantId: a.tenant.id } });
    expect(p).toMatchObject({ council: 'CRBM', councilNumber: '1234', councilUf: 'SP', registration: 'CRBM-SP 1234' });

    await prisma.professional.update({ where: { id: p.id }, data: { council: null, councilNumber: null, councilUf: null, registration: 'registro antigo 99' } });
    expect(await updateProfessional(p.id, null, form({ council: 'MANTER' }))).toMatchObject({ success: true });
    expect(await prisma.professional.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ registration: 'registro antigo 99', council: null });
  });

  it('a tela do odontograma aberta pelo endereço volta ao início com o aviso', async () => {
    const { requireSegmentFeature } = await import('@/lib/segment-server');
    await expect(requireSegmentFeature(a.tenant.id, 'odontograma')).rejects.toThrow('redirect /dashboard?outro-tipo=odontograma');
    await expect(requireSegmentFeature(b.tenant.id, 'odontograma')).resolves.toBeUndefined();
  });

  it('trocar e voltar devolve tudo como estava', async () => {
    expect(await changeClinicType('ODONTOLOGIA')).toEqual({ ok: true });
    expect(await planQuoteItems(a.patient.id)).toHaveLength(1);
    expect(await ficha.getPatientRecord(a.patient.id).then((r) => r.findings)).toHaveLength(1);
  });
});
