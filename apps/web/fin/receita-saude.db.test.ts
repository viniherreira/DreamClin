import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('Receita Saúde: do recebimento ao arquivo (banco)', async () => {
  const { prisma, getTenantClient, encrypt, decrypt } = await import('@clinicaiq/db');
  const { setupFinance, categoryId } = await import('./setup');
  const { createTitles } = await import('./titles');
  const { saveHealthProfile } = await import('@/app/(app)/financeiro/relatorios/receita-saude/actions');
  const { GET } = await import('@/app/(app)/financeiro/relatorios/receita-saude/arquivo/route');

  const chave = process.env.ENCRYPTION_MASTER_KEY!;
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const CPF_ANA = '52998224725';
  const CPF_MAE = '11144477735';
  const CPF_PROF = '39053344705';
  let n = 0;
  const clinica = async (nome: string) => {
    const t = await prisma.tenant.create({ data: { clerkOrgId: `rs_${nome}_${suffix}`, name: `Receita ${nome}`, slug: `rs-${nome}-${suffix}` } });
    await prisma.subscription.create({ data: { tenantId: t.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') } });
    await setupFinance(t.id);
    const pessoa = (papel: 'OWNER' | 'RECEPTIONIST') =>
      prisma.user.create({ data: { tenantId: t.id, clerkUserId: `rs_${nome}_${papel}_${suffix}`, name: papel, email: `rs-${nome}-${papel}-${suffix}@teste.local`, role: papel } });
    return { t, dono: await pessoa('OWNER'), rec: await pessoa('RECEPTIONIST'), prof: await prisma.professional.create({ data: { tenantId: t.id, name: 'Dra. Íris', council: 'CRO' } }) };
  };
  const a = await clinica('a');
  const b = await clinica('b');
  const conta = (await prisma.financialAccount.findFirst({ where: { tenantId: a.t.id } }))!;
  const paciente = (name: string, cpf: string | null, extra: object = {}) =>
    prisma.patient.create({
      data: { tenantId: a.t.id, controlNumber: ++n, name, phoneEncrypted: encrypt('11999990000', chave, a.t.id), cpfEncrypted: cpf ? encrypt(cpf, chave, a.t.id) : null, ...extra },
    });
  let codigo = 0;
  const receber = async (patientId: string, cents: number, paidOn: string, extra: { professionalId?: string | null; reversed?: boolean } = {}) => {
    const r = await createTitles(
      { tenantId: a.t.id, userId: a.dono.id, db: getTenantClient(a.t.id) },
      {
        direction: 'RECEIVABLE',
        categoryId: categoryId(a.t.id, 'procedimentos_particulares'),
        issueDate: paidOn as never,
        dueDate: paidOn as never,
        amountCents: cents,
        patientId,
        professionalId: extra.professionalId === undefined ? a.prof.id : extra.professionalId,
      },
    );
    if (!r.ok) throw new Error(r.message);
    await prisma.financialTransaction.create({
      data: {
        tenantId: a.t.id,
        code: ++codigo,
        kind: 'RECEIPT',
        accountId: conta.id,
        titleId: r.data.ids[0],
        patientId,
        amount: cents / 100,
        signedAmount: cents / 100,
        competence: paidOn.slice(0, 7),
        paidOn: new Date(`${paidOn}T00:00:00Z`),
        methodKind: 'PIX',
        createdById: a.dono.id,
        reversedAt: extra.reversed ? new Date() : null,
      },
    });
  };
  const como = (u: { clerkUserId: string | null }) => void (logado = u.clerkUserId);
  const baixar = (profissional: string, mes = '2026-11') => GET(new NextRequest(`http://localhost/x?profissional=${profissional}&mes=${mes}`));

  beforeEach(() => {
    vi.stubEnv('FINANCEIRO_COMPLETO', 'todos');
    vi.stubEnv('RECEITA_SAUDE', 'todos');
  });
  afterEach(() => void vi.unstubAllEnvs());
  afterAll(async () => {
    for (const { t } of [a, b]) {
      const w = { tenantId: t.id };
      await prisma.financialTransaction.deleteMany({ where: w });
      await prisma.financialTitle.deleteMany({ where: w });
      await prisma.finPaymentMethodFee.deleteMany({ where: w });
      await prisma.finPaymentMethod.deleteMany({ where: w });
      await prisma.financialCategory.deleteMany({ where: { ...w, parentId: { not: null } } });
      await prisma.financialCategory.deleteMany({ where: w });
      await prisma.financialAccount.deleteMany({ where: w });
      await prisma.auditLog.deleteMany({ where: w });
      await prisma.professional.deleteMany({ where: w });
      await prisma.patient.updateMany({ where: w, data: { financialResponsibleId: null } });
      await prisma.patient.deleteMany({ where: w });
      await prisma.user.deleteMany({ where: w });
      await prisma.subscription.deleteMany({ where: w });
      await prisma.clinicUnit.deleteMany({ where: w });
      await prisma.tenant.deleteMany({ where: { id: t.id } });
    }
  });

  it('guarda o CPF cifrado, recusa CPF errado e não aceita a recepção', async () => {
    const dados = { professionalId: a.prof.id, cpf: '390.533.447-05', occupation: '226', registry: '' };
    como(a.rec);
    expect((await saveHealthProfile(dados)).ok).toBe(false);
    como(a.dono);
    expect((await saveHealthProfile({ ...dados, cpf: '111.111.111-11' })).ok).toBe(false);
    expect((await saveHealthProfile({ ...dados, occupation: '999' })).ok).toBe(false);
    expect((await baixar(a.prof.id)).status).toBe(400);
    expect(await saveHealthProfile(dados)).toEqual({ ok: true });
    const p = (await prisma.professional.findFirst({ where: { id: a.prof.id } }))!;
    expect(p.cpfEncrypted).not.toContain(CPF_PROF);
    expect(decrypt(p.cpfEncrypted!, chave, a.t.id)).toBe(CPF_PROF);
    // Em branco mantém o que já estava.
    expect(await saveHealthProfile({ ...dados, cpf: '', registry: 'SP-1' })).toEqual({ ok: true });
    expect((await prisma.professional.findFirst({ where: { id: a.prof.id } }))?.cpfEncrypted).toBe(p.cpfEncrypted);
  });

  it('o arquivo tem só o que foi recebido no mês, com CPF, e separa quem paga de quem é atendido', async () => {
    const mae = await paciente('Mãe', CPF_MAE);
    const filha = await paciente('Filha', CPF_ANA, { financialResponsibleId: mae.id });
    const semCpf = await paciente('Sem CPF', null);
    await receber(filha.id, 25_000, '2026-11-05');
    await receber(filha.id, 9_990, '2026-10-30');
    await receber(semCpf.id, 1_111, '2026-11-06');
    await receber(mae.id, 2_222, '2026-11-07', { reversed: true });
    await receber(mae.id, 3_333, '2026-11-08', { professionalId: null });
    como(a.dono);
    const r = await baixar(a.prof.id);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toContain('receita-saude-2026-11-dra-iris.csv');
    expect(await r.text()).toBe(`05/11/2026;R01.001.001;226;250,00;;Atendimento odontologico;PF;${CPF_MAE};${CPF_ANA};;;;;S;${CPF_PROF};SP-1\r\n`);
    expect(await prisma.auditLog.count({ where: { tenantId: a.t.id, action: 'HEALTH_RECEIPT_EXPORTED' } })).toBe(1);
  });

  it('recepção, outra clínica, chave desligada e mês futuro não baixam', async () => {
    como(a.rec);
    expect((await baixar(a.prof.id)).status).toBe(403);
    como(b.dono);
    expect((await baixar(a.prof.id)).status).toBe(404);
    expect((await saveHealthProfile({ professionalId: a.prof.id, cpf: CPF_MAE, occupation: '225', registry: '' })).ok).toBe(false);
    como(a.dono);
    expect((await baixar(a.prof.id, '2099-01')).status).toBe(400);
    vi.stubEnv('RECEITA_SAUDE', '');
    expect((await baixar(a.prof.id)).status).toBe(404);
  });

  it('conta em só leitura baixa o próprio dado, mas não grava nada', async () => {
    await prisma.subscription.update({ where: { tenantId: a.t.id }, data: { status: 'SUSPENDED', currentPeriodEnd: new Date('2020-01-01') } });
    como(a.dono);
    const antes = await prisma.auditLog.count({ where: { tenantId: a.t.id } });
    expect((await saveHealthProfile({ professionalId: a.prof.id, cpf: CPF_MAE, occupation: '225', registry: '' })).ok).toBe(false);
    expect((await baixar(a.prof.id)).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { tenantId: a.t.id } })).toBe(antes);
    expect((await prisma.professional.findFirst({ where: { id: a.prof.id } }))?.healthOccupation).toBe('226');
  });
});
