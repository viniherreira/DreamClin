import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => undefined,
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }), headers: async () => new Headers() }));

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const enviados: string[] = [];
vi.mock('@/lib/whatsapp', () => ({ dispatchQuoteMessage: async (id: string) => void enviados.push(id) }));

/** Enviar orçamento não pode desfazer uma resposta que já existe. */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('enviar orçamento (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const acoes = await import('./actions');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `enq_${suffix}`, name: 'ENQ', slug: `enq-${suffix}` } });
  await prisma.subscription.create({ data: { tenantId: tenant.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') } });
  const dono = await prisma.user.create({ data: { tenantId: tenant.id, clerkUserId: `user_enq_${suffix}`, name: 'Dono', email: `enq-${suffix}@teste.local`, role: 'OWNER' } });
  const pac = await prisma.patient.create({ data: { tenantId: tenant.id, controlNumber: 1, name: 'Paciente 1', phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenant.id), lgpdConsentAt: new Date() } });
  const orcamento = (n: number) =>
    prisma.quote.create({ data: { tenantId: tenant.id, patientId: pac.id, number: n, publicToken: `tok_${suffix}_${n}`, subtotal: 100, total: 100, validUntil: new Date('2099-01-01') } });

  afterAll(async () => {
    const t = { tenantId: tenant.id };
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.quote.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
    await prisma.user.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  });

  it.each(['ACCEPTED', 'REJECTED'] as const)('%s: recusa, não muda a situação e não manda mensagem', async (status) => {
    logado = dono.clerkUserId;
    const q = await orcamento(status === 'ACCEPTED' ? 1 : 2);
    await prisma.quote.update({ where: { id: q.id }, data: { status } });
    const r = await acoes.sendQuote(q.id);
    expect(r.ok).toBe(false);
    expect(r.message).toBeTruthy();
    await acoes.markQuoteSent(q.id);
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe(status);
    expect(enviados).not.toContain(q.id);
  });

  it('rascunho: envia', async () => {
    logado = dono.clerkUserId;
    const q = await orcamento(3);
    expect(await acoes.sendQuote(q.id)).toEqual({ ok: true });
    const depois = await prisma.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(depois.status).toBe('SENT');
    expect(depois.sentAt).not.toBeNull();
    expect(enviados).toContain(q.id);
  });
});
