import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));

let logado = '';
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: logado }),
  clerkClient: async () => ({
    users: {
      getUser: async () => ({ publicMetadata: {}, firstName: 'Teste', lastName: null, primaryEmailAddressId: 'e', emailAddresses: [{ id: 'e', emailAddress: `${logado}@teste.local`, verification: { status: 'verified' } }] }),
      updateUserMetadata: async () => undefined,
    },
  }),
}));

/** Cadastro: o tipo é obrigatório quando a pergunta existe e decide o catálogo inicial. */
const envFile = resolve(__dirname, '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('tipo de clínica no cadastro (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { completeOnboarding } = await import('./actions');
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const contas = ['um', 'dois', 'tres'].map((n) => `tipo_${n}_${suffix}`);
  const clinica = (conta: string) =>
    prisma.tenant.findUnique({ where: { clerkOrgId: `user_${conta}` }, include: { procedures: { include: { category: true } } } });
  const form = (v: Record<string, string>) => {
    const f = new FormData();
    for (const [k, x] of Object.entries({ name: `Clínica ${suffix}`, product: 'AGENDA', ...v })) f.set(k, x);
    return f;
  };

  beforeEach(() => {
    process.env.TIPO_DE_CLINICA = 'todos';
  });

  afterAll(async () => {
    delete process.env.TIPO_DE_CLINICA;
    for (const c of contas) {
      const t = await clinica(c);
      if (!t) continue;
      const w = { tenantId: t.id };
      await prisma.procedure.deleteMany({ where: w });
      await prisma.procedureCategory.deleteMany({ where: w });
      await prisma.auditLog.deleteMany({ where: w });
      await prisma.user.deleteMany({ where: w });
      await prisma.subscription.deleteMany({ where: w });
      await prisma.tenant.delete({ where: { id: t.id } });
    }
  });

  it('sem escolher o tipo não cria nada', async () => {
    logado = contas[0];
    expect(await completeOnboarding(null, form({}))).toMatchObject({ success: false, errors: { segment: ['Escolha o tipo da sua clínica.'] } });
    expect(await clinica(contas[0])).toBeNull();
  });

  it('Estética nasce com procedimentos de estética, sem preço e sem nada de dente', async () => {
    logado = contas[1];
    await completeOnboarding(null, form({ segment: 'ESTETICA' }));
    const t = await clinica(contas[1]);
    expect(t?.segment).toBe('ESTETICA');
    expect(t!.procedures.length).toBeGreaterThan(5);
    expect(t!.procedures.every((p) => Number(p.basePrice) === 0 && p.segment === 'ESTETICA')).toBe(true);
    expect(t!.procedures.map((p) => `${p.name} ${p.category?.name}`).join(' ')).not.toMatch(/dente|odonto|canal|implante|clareamento/i);
  });

  it('com a pergunta desligada, a clínica nasce como sempre nasceu', async () => {
    delete process.env.TIPO_DE_CLINICA;
    logado = contas[2];
    await completeOnboarding(null, form({}));
    const t = await clinica(contas[2]);
    expect(t?.segment).toBe('ODONTOLOGIA');
    expect(t!.procedures).toHaveLength(0);
  });
});
