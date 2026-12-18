import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': 'teste', 'x-forwarded-for': '10.0.0.77' }) }));
let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

// Um PNG de 1x1: o depósito de arquivos do teste devolve sempre ele.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let conteudo: Buffer = PNG;
const apagados: string[] = [];
vi.mock('@/lib/storage', async (original) => ({
  ...(await original<typeof import('@/lib/storage')>()),
  storageEnabled: () => true,
  signUploadUrl: async (p: string) => `https://teste.local/${p}`,
  signObject: async (p: string) => `https://teste.local/ver/${p}`,
  objectHead: async () => ({ head: new Uint8Array(conteudo.subarray(0, 32)), size: conteudo.length, contentType: 'image/png' }),
  downloadObject: async () => ({ bytes: new Uint8Array(conteudo).buffer, contentType: 'image/png' }),
  deleteObject: async (p: string) => void apagados.push(p),
}));

/**
 * Antes e depois (F3): a exportação só sai com a autorização de divulgação
 * assinada, inclusive pelo endereço direto, e nada atravessa de clínica.
 */
const envFile = resolve(__dirname, '..', '..', '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('antes e depois (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { GET } = await import('./route');
  const { createPhotoSession, finishPhotoUpload, requestImageConsent, revokeImageConsent, startPhotoUpload } = await import('../before-after-actions');
  const { loadBeforeAfter, loadConsents } = await import('../before-after-data');
  const { saveDocumentAction } = await import('../docs-actions');
  const { signDocument } = await import('../../../../assinar/[token]/actions');
  const { finishPhoneUpload, getUploadSession, startPhoneUpload } = await import('../../../../enviar/[token]/actions');
  const { exportPatientData } = await import('@/lib/patient-lgpd');
  const { NEW_CLINIC_PRIVACY } = await import('@/lib/privacy-settings');
  const { clinicToday } = await import('@/lib/tz');
  const { addDays } = await import('@/lib/financeiro/dates');

  const hoje = clinicToday();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = async (nome: string, segment: 'ESTETICA' | 'ODONTOLOGIA') => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `ad_${nome}_${suffix}`, name: `AD ${nome}`, slug: `ad-${nome}-${suffix}`, segment, settings: { privacy: { ...NEW_CLINIC_PRIVACY } } } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true } });
    const pessoa = async (role: 'OWNER' | 'RECEPTIONIST') => {
      const clerkUserId = `user_ad_${nome}_${role}_${suffix}`;
      await prisma.user.create({ data: { tenantId, clerkUserId, name: `${role} ${nome}`, email: `ad-${nome}-${role}-${suffix}@teste.local`.toLowerCase(), role } });
      return clerkUserId;
    };
    const dono = await pessoa('OWNER');
    const recepcao = await pessoa('RECEPTIONIST');
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    const paciente = await prisma.patient.create({ data: { tenantId, controlNumber: 1, name: `Paciente ${nome}`, phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenantId), lgpdConsentAt: new Date() } });
    const marca = (dia: string) => prisma.appointment.create({ data: { tenantId, patientId: paciente.id, professionalId: prof.id, startTime: new Date(`${dia}T14:00:00Z`), endTime: new Date(`${dia}T15:00:00Z`), status: 'ATTENDED' } });
    return { tenantId, dono, recepcao, paciente, antes: await marca(addDays(hoje, -30)), depois: await marca(hoje) };
  };
  const a = await clinica('a', 'ESTETICA');
  const b = await clinica('b', 'ESTETICA');
  const odonto = await clinica('odonto', 'ODONTOLOGIA');
  type Clinica = typeof a;

  afterAll(async () => {
    for (const { tenantId } of [a, b, odonto]) {
      const t = { tenantId };
      await prisma.beforeAfterPhoto.deleteMany({ where: t });
      await prisma.imageConsent.deleteMany({ where: t });
      await prisma.signatureRequest.deleteMany({ where: t });
      await prisma.patientDocument.deleteMany({ where: t });
      await prisma.uploadSession.deleteMany({ where: t });
      await prisma.patientFile.deleteMany({ where: t });
      await prisma.patientFolder.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.appointment.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patient.deleteMany({ where: t });
      await prisma.professional.deleteMany({ where: t });
      await prisma.user.deleteMany({ where: t });
      await prisma.subscription.deleteMany({ where: t });
      await prisma.tenant.delete({ where: { id: tenantId } });
    }
  }, 60_000);

  beforeEach(() => {
    logado = a.dono;
    conteudo = PNG;
    apagados.length = 0;
  });

  const meta = { name: 'frente.png', type: 'image/png', size: PNG.length };
  const foto = async (c: Clinica, appointmentId: string, angle = 'FRENTE', angleLabel: string | null = null) => {
    const s = await startPhotoUpload(c.paciente.id, meta);
    if (!s.ok) return s;
    return finishPhotoUpload(c.paciente.id, { path: s.path, name: meta.name, type: meta.type, appointmentId, procedureId: null, angle, angleLabel });
  };
  const exporta = (c: Clinica, antes: string, depois: string) => GET(new Request(`https://teste.local/x?antes=${antes}&depois=${depois}&marca=1`), { params: Promise.resolve({ id: c.paciente.id }) });
  const assina = async (url: string) => {
    const quem = logado;
    logado = null;
    const r = await signDocument(url.split('/').pop()!, { name: 'Paciente a', cpf: '', method: 'ACCEPTED', agree: true });
    logado = quem;
    return r;
  };

  it('a exportação fica bloqueada até o paciente assinar a divulgação, e volta a bloquear quando ele retira', async () => {
    expect(await foto(a, a.antes.id)).toEqual({ ok: true });
    expect(await foto(a, a.depois.id)).toEqual({ ok: true });
    const d = await loadBeforeAfter(a.tenantId, a.paciente.id);
    const [depois, antes] = d.photos;
    expect([antes.takenOn, depois.takenOn]).toEqual([addDays(hoje, -30), hoje]);
    expect((await exporta(a, antes.id, depois.id)).status).toBe(403);

    // O uso clínico assinado não libera a divulgação.
    const clinico = await requestImageConsent(a.paciente.id, 'CLINICAL');
    expect(clinico.ok && (await assina(clinico.url)).ok).toBe(true);
    expect((await exporta(a, antes.id, depois.id)).status).toBe(403);

    const pedido = await requestImageConsent(a.paciente.id, 'DISCLOSURE');
    if (!pedido.ok) throw new Error(pedido.message);
    expect((await exporta(a, antes.id, depois.id)).status).toBe(403);
    // Enquanto espera, um link novo usa o mesmo documento, e o texto não muda.
    const outro = await requestImageConsent(a.paciente.id, 'DISCLOSURE');
    expect(await prisma.imageConsent.count({ where: { patientId: a.paciente.id, kind: 'DISCLOSURE' } })).toBe(1);
    const doc = await prisma.imageConsent.findFirstOrThrow({ where: { patientId: a.paciente.id, kind: 'DISCLOSURE' } });
    expect((await saveDocumentAction(a.paciente.id, { id: doc.documentId, kind: 'FREE', title: 'x', body: '<p>outro texto</p>' })).ok).toBe(false);
    expect(outro.ok && (await assina(outro.url)).ok).toBe(true);

    const ok = await exporta(a, antes.id, depois.id);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('image/png');
    expect((await ok.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect(await prisma.auditLog.count({ where: { tenantId: a.tenantId, action: 'BEFORE_AFTER_EXPORTED' } })).toBe(1);
    // Trocadas, não saem.
    expect((await exporta(a, depois.id, antes.id)).status).toBe(400);
    expect((await requestImageConsent(a.paciente.id, 'DISCLOSURE')).ok).toBe(false);

    expect(await revokeImageConsent(a.paciente.id, doc.id)).toEqual({ ok: true });
    expect((await exporta(a, antes.id, depois.id)).status).toBe(403);
    expect((await loadConsents(a.tenantId, a.paciente.id)).map((c) => c.state)).toEqual(['SIGNED', 'REVOKED']);
    const arquivo = await exportPatientData(a.tenantId, a.paciente.id);
    expect(arquivo?.autorizacoesDeImagem).toHaveLength(2);
    expect(arquivo?.arquivos[0]).toMatchObject({ antesEDepois: { angulo: 'Frente' } });
  });

  it('recusa arquivo que não é foto, ângulo inventado, área sem nome e atendimento de outro paciente', async () => {
    conteudo = Buffer.from('<html><script>1</script></html>'.padEnd(64));
    expect((await foto(a, a.antes.id)).ok).toBe(false);
    expect(apagados).toHaveLength(1);
    conteudo = PNG;
    expect((await foto(a, a.antes.id, 'DE_CIMA')).ok).toBe(false);
    expect((await foto(a, a.antes.id, 'LIVRE', '  ')).ok).toBe(false);
    expect((await foto(a, b.antes.id)).ok).toBe(false);
    expect((await finishPhotoUpload(a.paciente.id, { path: `${b.tenantId}/${b.paciente.id}/${crypto.randomUUID()}-x.png`, name: 'x.png', type: 'image/png', appointmentId: a.antes.id, procedureId: null, angle: 'FRENTE' })).ok).toBe(false);
    expect((await startPhotoUpload(a.paciente.id, { ...meta, type: 'image/heic' })).ok).toBe(false);
  });

  it('pelo celular: o link só sobe fotos deste atendimento, com o ângulo', async () => {
    const s = await createPhotoSession(a.paciente.id, a.depois.id, null);
    if (!s.ok) throw new Error(s.message);
    const token = s.url.split('/').pop()!;
    logado = null;
    expect(await getUploadSession(token)).toMatchObject({ beforeAfter: true, firstName: 'Paciente' });
    expect((await startPhoneUpload(token, { ...meta, type: 'application/pdf' })).ok).toBe(false);
    const up = await startPhoneUpload(token, meta);
    if (!up.ok) throw new Error(up.message);
    expect((await finishPhoneUpload(token, { path: up.path, name: 'a.png', type: 'image/png' })).ok).toBe(false);
    expect(await finishPhoneUpload(token, { path: up.path, name: 'a.png', type: 'image/png', angle: 'LIVRE', angleLabel: 'Abdômen' })).toEqual({ ok: true });
    expect(await prisma.beforeAfterPhoto.findFirstOrThrow({ where: { patientId: a.paciente.id, angle: 'LIVRE' } })).toMatchObject({ angleLabel: 'Abdômen', appointmentId: a.depois.id });
  });

  it('só quem vê o prontuário, só na estética, e nada atravessa de clínica', async () => {
    const fotos = (await loadBeforeAfter(a.tenantId, a.paciente.id)).photos.filter((f) => f.angle === 'FRENTE');
    logado = a.recepcao;
    expect((await foto(a, a.antes.id)).ok).toBe(false);
    expect((await exporta(a, fotos[1].id, fotos[0].id)).status).toBe(403);
    logado = b.dono;
    expect((await foto(a, a.antes.id)).ok).toBe(false);
    expect((await requestImageConsent(a.paciente.id, 'DISCLOSURE')).ok).toBe(false);
    expect((await loadBeforeAfter(b.tenantId, a.paciente.id)).photos).toEqual([]);
    // A clínica b com a própria autorização não exporta foto da clínica a.
    const p = await requestImageConsent(b.paciente.id, 'DISCLOSURE');
    if (!p.ok) throw new Error(p.message);
    await assina(p.url);
    expect((await exporta(b, fotos[1].id, fotos[0].id)).status).toBe(404);
    logado = odonto.dono;
    expect((await foto(odonto, odonto.antes.id)).ok).toBe(false);
    expect((await exporta(odonto, 'x', 'y')).status).toBe(403);
  });

  it('conta em só leitura não grava', async () => {
    await prisma.subscription.update({ where: { tenantId: a.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
    vi.stubEnv('ESTETICA_FERRAMENTAS', 'todos');
    const antes = await prisma.beforeAfterPhoto.count({ where: { tenantId: a.tenantId } });
    expect((await foto(a, a.antes.id)).ok).toBe(false);
    expect((await requestImageConsent(a.paciente.id, 'DISCLOSURE')).ok).toBe(false);
    expect(await prisma.beforeAfterPhoto.count({ where: { tenantId: a.tenantId } })).toBe(antes);
    await prisma.subscription.update({ where: { tenantId: a.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
    vi.unstubAllEnvs();
  });
});
