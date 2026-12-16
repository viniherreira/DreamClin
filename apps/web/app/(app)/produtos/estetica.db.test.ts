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

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

/**
 * Ferramentas de estética (F2): produtos e lotes, ficha de avaliação e mapa de
 * aplicação. Concluir o mapa escreve a evolução e baixa o lote, e nada atravessa
 * de uma clínica para outra.
 */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('ferramentas de estética (banco)', async () => {
  const { prisma, encrypt, getTenantClient } = await import('@clinicaiq/db');
  const { saveProduct, addLot, updateLot, setLotDiscarded, lotTrace } = await import('./actions');
  const { loadProducts } = await import('./data');
  const { saveAssessment, saveMap, deleteDraftMap, concludeMapAction } = await import('../pacientes/[id]/aesthetic-actions');
  const { loadAesthetic } = await import('../pacientes/[id]/aesthetic-data');
  const { assessmentAlerts } = await import('@/lib/aesthetic-server');
  const { NEW_CLINIC_PRIVACY } = await import('@/lib/privacy-settings');
  const { clinicToday } = await import('@/lib/tz');
  const { addDays, dayToDate } = await import('@/lib/financeiro/dates');
  const { exportPatientData } = await import('@/lib/patient-lgpd');

  const hoje = clinicToday();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = async (nome: string, segment: 'ESTETICA' | 'ODONTOLOGIA') => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `es_${nome}_${suffix}`, name: `ES ${nome}`, slug: `es-${nome}-${suffix}`, segment, settings: { privacy: { ...NEW_CLINIC_PRIVACY } } } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true } });
    const pessoa = async (role: 'OWNER' | 'RECEPTIONIST') => {
      const clerkUserId = `user_es_${nome}_${role}_${suffix}`;
      await prisma.user.create({ data: { tenantId, clerkUserId, name: `${role} ${nome}`, email: `es-${nome}-${role}-${suffix}@teste.local`.toLowerCase(), role } });
      return clerkUserId;
    };
    const dono = await pessoa('OWNER');
    const recepcao = await pessoa('RECEPTIONIST');
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    const paciente = await prisma.patient.create({
      data: { tenantId, controlNumber: 1, name: `Paciente ${nome}`, phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenantId), lgpdConsentAt: new Date() },
    });
    const atendimento = await prisma.appointment.create({
      data: { tenantId, patientId: paciente.id, professionalId: prof.id, startTime: new Date(`${hoje}T14:00:00Z`), endTime: new Date(`${hoje}T15:00:00Z`), status: 'ATTENDED' },
    });
    return { tenantId, dono, recepcao, prof, paciente, atendimento };
  };
  const a = await clinica('a', 'ESTETICA');
  const b = await clinica('b', 'ESTETICA');
  const odonto = await clinica('odonto', 'ODONTOLOGIA');
  type Clinica = typeof a;

  afterAll(async () => {
    for (const { tenantId } of [a, b, odonto]) {
      const t = { tenantId };
      await prisma.lotUsage.deleteMany({ where: t });
      await prisma.applicationPoint.deleteMany({ where: t });
      await prisma.applicationMap.deleteMany({ where: t });
      await prisma.aestheticAssessment.deleteMany({ where: t });
      await prisma.productLot.deleteMany({ where: t });
      await prisma.aestheticProduct.deleteMany({ where: t });
      await prisma.evolution.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.appointment.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patient.deleteMany({ where: t });
      await prisma.professional.deleteMany({ where: t });
      // O financeiro nasce com a conta a pagar da compra do lote.
      await prisma.financialTitleAllocation.deleteMany({ where: t });
      await prisma.financialTitle.deleteMany({ where: t });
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

  let n = 0;
  /** Um produto com um lote, direto pelas telas. */
  const lote = async (quantity = '100', expiresOn = addDays(hoje, 200), openDays: number | null = 30) => {
    const p = await saveProduct({ name: `Toxina ${++n}`, kind: 'TOXINA', unit: 'U', yieldPerPackage: '100', openDays, lowBalance: '' });
    if (!p.ok) throw new Error(p.message);
    const r = await addLot({ productId: p.data.id, number: `l${n}`, expiresOn, receivedOn: hoje, quantity, payable: null });
    if (!r.ok) throw new Error(r.message);
    return prisma.productLot.findFirstOrThrow({ where: { productId: p.data.id } });
  };
  const ponto = (lotId: string, quantity = 400) => ({ view: 'FACE_FRONT', shape: 'POINT' as const, x: 500, y: 300, radius: null, region: 'Glabela', lotId, quantity, plane: null, technique: null, note: null });
  const mapa = async (points: ReturnType<typeof ponto>[], c: Clinica = a, appointmentId = c.atendimento.id) => {
    const r = await saveMap(c.paciente.id, null, { title: 'Toxina do rosto', appointmentId, professionalId: c.prof.id, notes: 'Sem intercorrência', points });
    if (!r.ok) throw new Error(r.message);
    return r.id;
  };

  it('concluir o mapa escreve a evolução, baixa o lote, abre o frasco e lista quem recebeu', async () => {
    const l = await lote();
    const id = await mapa([ponto(l.id, 400), ponto(l.id, 650)]);
    expect(await concludeMapAction(id)).toEqual({ ok: true });

    const depoisLote = await prisma.productLot.findUniqueOrThrow({ where: { id: l.id } });
    expect(Number(depoisLote.used)).toBe(10.5);
    expect(depoisLote.openedOn?.toISOString().slice(0, 10)).toBe(hoje);
    const m = await prisma.applicationMap.findUniqueOrThrow({ where: { id } });
    expect(m.status).toBe('DONE');
    const ev = await prisma.evolution.findUniqueOrThrow({ where: { id: m.evolutionId! } });
    expect(ev.patientId).toBe(a.paciente.id);
    expect(ev.description).toContain('Glabela');
    expect(ev.description).toContain(l.number);

    const quem = await lotTrace(l.id);
    expect(quem.ok && quem.data.rows).toMatchObject([{ patientId: a.paciente.id, quantity: 1050 }]);
    expect(await prisma.auditLog.count({ where: { tenantId: a.tenantId, action: 'LOT_TRACE_VIEWED', entityId: l.id } })).toBe(1);

    // Concluído não muda, não some e não baixa de novo.
    expect((await concludeMapAction(id)).ok).toBe(false);
    expect((await deleteDraftMap(a.paciente.id, id)).ok).toBe(false);
    expect((await saveMap(a.paciente.id, id, { title: 'Outro', appointmentId: a.atendimento.id, points: [] })).ok).toBe(false);
    expect(await prisma.applicationPoint.count({ where: { mapId: id } })).toBe(2);
    expect(Number((await prisma.productLot.findUniqueOrThrow({ where: { id: l.id } })).used)).toBe(10.5);
  });

  it('dois cliques ao mesmo tempo concluem uma vez só', async () => {
    const l = await lote();
    const id = await mapa([ponto(l.id, 1000)]);
    const r = await Promise.all([concludeMapAction(id), concludeMapAction(id)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(Number((await prisma.productLot.findUniqueOrThrow({ where: { id: l.id } })).used)).toBe(10);
    expect(await prisma.lotUsage.count({ where: { mapId: id } })).toBe(1);
  });

  it('dois mapas ao mesmo tempo não deixam o lote negativo', async () => {
    const l = await lote('10');
    const ids = [await mapa([ponto(l.id, 700)]), await mapa([ponto(l.id, 700)])];
    const r = await Promise.all(ids.map((id) => concludeMapAction(id)));
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(Number((await prisma.productLot.findUniqueOrThrow({ where: { id: l.id } })).used)).toBe(7);
  });

  it('lote vencido, descartado ou com saldo curto não é aplicado, e nada fica pela metade', async () => {
    const vencido = await lote();
    const rascunho = await mapa([ponto(vencido.id)]);
    await prisma.productLot.update({ where: { id: vencido.id }, data: { expiresOn: dayToDate(addDays(hoje, -1)) } });
    const r = await concludeMapAction(rascunho);
    expect(r.ok).toBe(false);
    expect((await prisma.applicationMap.findUniqueOrThrow({ where: { id: rascunho } })).status).toBe('DRAFT');
    expect(await prisma.lotUsage.count({ where: { mapId: rascunho } })).toBe(0);
    // Vencido não entra em mapa novo nem aparece na lista de escolha.
    expect((await saveMap(a.paciente.id, null, { title: 'Novo', points: [ponto(vencido.id)] })).ok).toBe(false);
    expect((await loadAesthetic(a.tenantId, a.paciente.id)).lots.some((x) => x.id === vencido.id)).toBe(false);

    // Aberto há mais de 30 dias também venceu, mesmo com validade longa.
    const aberto = await lote();
    await prisma.productLot.update({ where: { id: aberto.id }, data: { openedOn: dayToDate(addDays(hoje, -40)) } });
    expect((await saveMap(a.paciente.id, null, { title: 'Novo', points: [ponto(aberto.id)] })).ok).toBe(false);

    const fora = await lote();
    expect((await setLotDiscarded(fora.id, true, 'Quebrou')).ok).toBe(true);
    expect((await saveMap(a.paciente.id, null, { title: 'Novo', points: [ponto(fora.id)] })).ok).toBe(false);

    const bom = await lote();
    const curto = await lote('5');
    const id = await mapa([ponto(bom.id, 400), ponto(curto.id, 600)]);
    expect((await concludeMapAction(id)).ok).toBe(false);
    // O primeiro lote tinha saldo, mas a recusa do segundo desfaz tudo.
    expect(Number((await prisma.productLot.findUniqueOrThrow({ where: { id: bom.id } })).used)).toBe(0);
  });

  it('mapa sem atendimento ou sem ponto não conclui', async () => {
    const l = await lote();
    expect((await concludeMapAction(await mapa([ponto(l.id)], a, ''))).ok).toBe(false);
    expect((await concludeMapAction(await mapa([]))).ok).toBe(false);
  });

  it('cada avaliação fica no histórico e a última manda nos alertas', async () => {
    expect((await saveAssessment(a.paciente.id, { complaint: 'Rugas na testa', phototype: 3, skinType: null, glogau: 2, areas: ['Testa'], contraindications: { gestacao: 'segundo trimestre' } })).ok).toBe(true);
    expect((await saveAssessment(a.paciente.id, { complaint: 'Retorno', phototype: 3, skinType: null, glogau: 2, areas: [], contraindications: { anticoagulante: '' } })).ok).toBe(true);
    const d = await loadAesthetic(a.tenantId, a.paciente.id);
    expect(d.assessments.map((x) => x.complaint)).toEqual(['Retorno', 'Rugas na testa']);
    expect((await assessmentAlerts(a.tenantId, a.paciente.id)).map((x) => x.key)).toEqual(['anticoagulante']);
    expect((await saveAssessment(a.paciente.id, { phototype: null, skinType: null, glogau: null, areas: [], contraindications: {} })).ok).toBe(false);
    expect(JSON.stringify(await exportPatientData(a.tenantId, a.paciente.id))).toContain('Rugas na testa');
  });

  it('nada passa de uma clínica para a outra', async () => {
    const l = await lote();
    const id = await mapa([ponto(l.id)]);
    logado = b.dono;
    expect((await lotTrace(l.id)).ok).toBe(false);
    expect((await updateLot({ id: l.id, expiresOn: addDays(hoje, 10), openedOn: null, quantity: '1' })).ok).toBe(false);
    expect((await setLotDiscarded(l.id, true)).ok).toBe(false);
    expect((await addLot({ productId: l.productId, number: 'x', expiresOn: addDays(hoje, 10), receivedOn: hoje, quantity: '1', payable: null })).ok).toBe(false);
    expect((await concludeMapAction(id)).ok).toBe(false);
    expect((await deleteDraftMap(a.paciente.id, id)).ok).toBe(false);
    expect((await saveMap(a.paciente.id, null, { title: 'Invasão', points: [] })).ok).toBe(false);
    expect((await saveMap(b.paciente.id, id, { title: 'Invasão', points: [] })).ok).toBe(false);
    // Lote e atendimento da outra clínica também não entram no mapa.
    expect((await saveMap(b.paciente.id, null, { title: 'Mistura', points: [ponto(l.id)] })).ok).toBe(false);
    expect((await saveMap(b.paciente.id, null, { title: 'Mistura', appointmentId: a.atendimento.id, points: [] })).ok).toBe(false);
    expect((await saveAssessment(a.paciente.id, { complaint: 'x', phototype: null, skinType: null, glogau: null, areas: [], contraindications: {} })).ok).toBe(false);
    expect(await loadProducts(getTenantClient(b.tenantId), hoje)).toEqual([]);
    const deB = await loadAesthetic(b.tenantId, a.paciente.id);
    expect([deB.maps, deB.assessments, deB.appointments, deB.lots]).toEqual([[], [], [], []]);
    expect(await prisma.applicationPoint.count({ where: { mapId: id } })).toBe(1);
  });

  it('recepção, odontologia e conta em só leitura não gravam', async () => {
    const produto = { name: 'Tentativa', kind: 'TOXINA', unit: 'U', openDays: null };
    logado = a.recepcao;
    expect((await saveProduct(produto)).ok).toBe(false);
    expect((await saveMap(a.paciente.id, null, { title: 'Tentativa', points: [] })).ok).toBe(false);
    expect(await assessmentAlerts(a.tenantId, a.paciente.id)).toEqual([]);
    logado = odonto.dono;
    expect((await saveProduct(produto)).ok).toBe(false);
    expect((await saveMap(odonto.paciente.id, null, { title: 'Tentativa', points: [] })).ok).toBe(false);
    logado = null;
    expect((await saveProduct(produto)).ok).toBe(false);

    logado = b.dono;
    await prisma.subscription.update({ where: { tenantId: b.tenantId }, data: { status: 'CANCELLED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
    process.env.ESTETICA_FERRAMENTAS = 'todos';
    try {
      expect((await saveProduct(produto)).ok).toBe(false);
    } finally {
      delete process.env.ESTETICA_FERRAMENTAS;
    }
    expect(await prisma.aestheticProduct.count({ where: { name: 'Tentativa' } })).toBe(0);
  });

  it('a unidade trava depois do lote, e o recebido não fica abaixo do aplicado', async () => {
    const l = await lote('20');
    const r = await concludeMapAction(await mapa([ponto(l.id, 1200)]));
    expect(r.ok).toBe(true);
    expect((await updateLot({ id: l.id, expiresOn: addDays(hoje, 90), openedOn: hoje, quantity: '10' })).ok).toBe(false);
    expect((await updateLot({ id: l.id, expiresOn: addDays(hoje, 90), openedOn: hoje, quantity: '40' })).ok).toBe(true);
    expect((await saveProduct({ id: l.productId, name: 'Toxina', kind: 'TOXINA', unit: 'mL', openDays: 30 })).ok).toBe(false);
  });

  it('a entrada do lote pode virar conta a pagar, e lote repetido é recusado', async () => {
    const p = await saveProduct({ name: 'Preenchedor', kind: 'ACIDO_HIALURONICO', unit: 'mL', openDays: null });
    if (!p.ok) throw new Error(p.message);
    const entrada = { productId: p.data.id, number: 'ah1', expiresOn: addDays(hoje, 300), receivedOn: hoje, quantity: '2,5', payable: { amountCents: 89_000, dueDate: addDays(hoje, 28) } };
    expect(await addLot(entrada)).toEqual({ ok: true });
    const l = await prisma.productLot.findFirstOrThrow({ where: { productId: p.data.id } });
    expect([l.number, Number(l.received)]).toEqual(['AH1', 2.5]);
    const t = await prisma.financialTitle.findUniqueOrThrow({ where: { id: l.titleId! } });
    expect([t.tenantId, t.direction]).toEqual([a.tenantId, 'PAYABLE']);
    expect((await addLot(entrada)).ok).toBe(false);
    expect(await prisma.financialTitle.count({ where: { tenantId: a.tenantId } })).toBe(1);
  });
});
