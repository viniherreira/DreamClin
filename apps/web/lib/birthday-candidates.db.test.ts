import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

/** O cron de aniversário escolhe os aniversariantes no banco, não numa amostra de 2000. */
describe.skipIf(!process.env.DATABASE_URL)('aniversariantes do dia (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { WHATSAPP_TEMPLATES } = await import('@clinicaiq/whatsapp');
  const { birthdayCandidates } = await import('./birthday-candidates');
  const key = process.env.ENCRYPTION_MASTER_KEY!;

  const s = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `bd_${s}`, name: 'Aniversário', slug: `bd-${s}` } });
  const outra = await prisma.tenant.create({ data: { clerkOrgId: `bd2_${s}`, name: 'Outra', slug: `bd2-${s}` } });
  let n = 0;
  const paciente = (tenantId: string, birth: string | null, extra: Record<string, unknown> = {}) =>
    prisma.patient.create({
      data: {
        tenantId,
        controlNumber: ++n,
        name: `Paciente ${n}`,
        phoneEncrypted: encrypt('11987650000', key, tenantId),
        birthDate: birth ? new Date(`${birth}T00:00:00.000Z`) : null,
        ...extra,
      },
    });

  // Muitos que não fazem aniversário hoje, criados antes: no código antigo,
  // eles enchiam a amostra e o aniversariante de verdade ficava de fora.
  await prisma.patient.createMany({
    data: Array.from({ length: 30 }, () => ({
      tenantId: tenant.id,
      controlNumber: ++n,
      name: `Outro ${n}`,
      phoneEncrypted: encrypt('11987650000', key, tenant.id),
      birthDate: new Date('1980-03-15T00:00:00.000Z'),
    })),
  });
  const hoje = await paciente(tenant.id, '1990-12-10');
  const jaRecebeu = await paciente(tenant.id, '1985-12-10');
  await prisma.whatsAppMessage.create({
    data: { tenantId: tenant.id, patientId: jaRecebeu.id, direction: 'OUTBOUND', templateName: WHATSAPP_TEMPLATES.birthday, content: 'Parabéns', createdAt: new Date('2026-12-10T09:00:00.000Z') },
  });
  const inativo = await paciente(tenant.id, '1991-12-10', { active: false });
  const apagado = await paciente(tenant.id, '1992-12-10', { deletedAt: new Date() });
  const deOutraClinica = await paciente(outra.id, '1993-12-10');
  const bissexto = await paciente(tenant.id, '2000-02-29');
  await paciente(tenant.id, null);

  afterAll(async () => {
    const em = { tenantId: { in: [tenant.id, outra.id] } };
    await prisma.whatsAppMessage.deleteMany({ where: em });
    await prisma.patient.deleteMany({ where: em });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, outra.id] } } });
    await prisma.$disconnect();
  });

  it('só quem faz aniversário hoje, ativo, da clínica dada e sem parabéns hoje', async () => {
    const ids = (await birthdayCandidates([tenant.id], '2026-12-10')).map((p) => p.id);
    expect(ids).toEqual([hoje.id]);
    expect(ids).not.toContain(jaRecebeu.id);
    expect(ids).not.toContain(inativo.id);
    expect(ids).not.toContain(apagado.id);
    expect(ids).not.toContain(deOutraClinica.id);
  });

  it('29/02 comemora no 28/02 dos anos que não são bissextos, e no 29/02 dos bissextos', async () => {
    expect((await birthdayCandidates([tenant.id], '2027-02-28')).map((p) => p.id)).toEqual([bissexto.id]);
    expect((await birthdayCandidates([tenant.id], '2028-02-28')).map((p) => p.id)).toEqual([]);
    expect((await birthdayCandidates([tenant.id], '2028-02-29')).map((p) => p.id)).toEqual([bissexto.id]);
  });

  it('sem clínica, não consulta nada', async () => {
    expect(await birthdayCandidates([], '2026-12-10')).toEqual([]);
  });
});
