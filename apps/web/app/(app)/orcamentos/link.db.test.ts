import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => undefined,
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }), headers: async () => new Headers() }));

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

vi.mock('@/crm/notify', () => ({ notifyCrm: async () => undefined }));

/** O caminho inteiro do link: enviar, o paciente responder, voltar para rascunho e enviar de novo. */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('orçamento pelo link (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const acoes = await import('./actions');
  const publico = await import('@/app/orcamento/[token]/actions');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `olk_${suffix}`, name: 'OLK', slug: `olk-${suffix}` } });
  await prisma.subscription.create({ data: { tenantId: tenant.id, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01') } });
  const dono = await prisma.user.create({ data: { tenantId: tenant.id, clerkUserId: `user_olk_${suffix}`, name: 'Dono', email: `olk-${suffix}@teste.local`, role: 'OWNER' } });
  const pac = await prisma.patient.create({ data: { tenantId: tenant.id, controlNumber: 1, name: 'Paciente 1', phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenant.id), lgpdConsentAt: new Date() } });
  const orcamento = (n: number) =>
    prisma.quote.create({ data: { tenantId: tenant.id, patientId: pac.id, number: n, publicToken: `tok_${suffix}_${n}`, subtotal: 100, total: 100, validUntil: new Date('2099-01-01') } });

  const ler = (id: string) => prisma.quote.findUniqueOrThrow({ where: { id } });
  beforeEach(() => {
    logado = dono.clerkUserId;
    vi.stubEnv('ORCAMENTO_LINK', 'todos');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    const t = { tenantId: tenant.id };
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.quote.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
    await prisma.user.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  });

  it('bandeira desligada: não envia nem entrega o link', async () => {
    vi.stubEnv('ORCAMENTO_LINK', '');
    const q = await orcamento(1);
    expect((await acoes.markQuoteSent(q.id)).ok).toBe(false);
    expect(await acoes.getQuoteShare(q.id)).toBeNull();
    expect((await ler(q.id)).status).toBe('DRAFT');
  });

  it('envia, o paciente aceita e a resposta fica gravada', async () => {
    const q = await orcamento(2);
    const share = await acoes.getQuoteShare(q.id);
    expect(share?.url).toContain(`/orcamento/${q.publicToken}`);
    expect(share?.phone).toBe('11987650000');

    // Em rascunho, o link não aceita resposta.
    expect((await publico.acceptPublicQuote(q.publicToken!, null)).ok).toBe(false);

    expect(await acoes.markQuoteSent(q.id)).toEqual({ ok: true });
    const visto = await publico.getPublicQuote(q.publicToken!);
    expect(visto?.status).toBe('SENT');
    expect(await publico.acceptPublicQuote(q.publicToken!, visto!.sentAt)).toEqual({ ok: true });
    expect((await ler(q.id)).status).toBe('ACCEPTED');

    // Clicar em enviar depois não desfaz a aprovação.
    expect((await acoes.markQuoteSent(q.id)).ok).toBe(false);
    expect((await ler(q.id)).status).toBe('ACCEPTED');
  });

  it('mudou e enviou de novo: a página antiga do paciente não aceita o valor que ele não viu', async () => {
    const q = await orcamento(3);
    await acoes.markQuoteSent(q.id);
    const antiga = await publico.getPublicQuote(q.publicToken!);

    expect(await acoes.reopenQuote(q.id)).toEqual({ ok: true });
    expect((await publico.acceptPublicQuote(q.publicToken!, antiga!.sentAt)).ok).toBe(false);
    await prisma.quote.update({ where: { id: q.id }, data: { total: 500 } });
    await new Promise((r) => setTimeout(r, 5));
    await acoes.markQuoteSent(q.id);
    const r = await publico.acceptPublicQuote(q.publicToken!, antiga!.sentAt);
    expect(r.ok).toBe(false);
    expect((await ler(q.id)).status).toBe('SENT');

    const nova = await publico.getPublicQuote(q.publicToken!);
    expect((await publico.acceptPublicQuote(q.publicToken!, nova!.sentAt)).ok).toBe(true);
  });

  it('recusado: volta para rascunho sem sobra da recusa', async () => {
    const q = await orcamento(4);
    await acoes.markQuoteSent(q.id);
    const p = await publico.getPublicQuote(q.publicToken!);
    expect((await publico.rejectPublicQuote(q.publicToken!, p!.sentAt, 'caro')).ok).toBe(true);
    expect(await acoes.reopenQuote(q.id)).toEqual({ ok: true });
    expect(await ler(q.id)).toMatchObject({ status: 'DRAFT', sentAt: null, rejectedAt: null, rejectReason: null });
  });

  it('validade vencida: pede para editar a data antes de enviar', async () => {
    const q = await orcamento(5);
    await prisma.quote.update({ where: { id: q.id }, data: { validUntil: new Date('2020-01-01') } });
    const r = await acoes.markQuoteSent(q.id);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/validade/);
    expect((await ler(q.id)).status).toBe('DRAFT');
  });
});
