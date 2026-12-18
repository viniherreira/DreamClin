import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }));

let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const enviar = vi.fn(async (_tenantId: string, _patientId: string, _work: string): Promise<{ success: boolean; error?: string }> => ({ success: true }));
vi.mock('@/lib/whatsapp', async (original) => ({ ...(await original<typeof import('@/lib/whatsapp')>()), dispatchProsthesisMessage: enviar }));

/**
 * Prótese com o laboratório (F4): idas e voltas com histórico, atraso, instalação
 * pela agenda, conta a pagar, e nada atravessa de uma clínica para outra.
 */
const envFile = resolve(__dirname, '..', '..', '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('prótese com o laboratório (banco)', async () => {
  const { prisma, encrypt, getTenantClient } = await import('@clinicaiq/db');
  const { saveOrder, addLab, moveOrder, installOptions, linkAppointment, notifyArrived, createLabPayable, cancelOrder, labReportAction, orderFiles } = await import('./actions');
  const { boardOrders, orderPrefill, orderOptions } = await import('./data');
  const { hasProsthetics, loadOrders, linkInstallation } = await import('@/lib/prosthetics-server');
  const { createAppointment } = await import('../agenda/actions');
  const { exportPatientData } = await import('@/lib/patient-lgpd');
  const { NEW_CLINIC_PRIVACY } = await import('@/lib/privacy-settings');
  const { clinicToday } = await import('@/lib/tz');
  const { addDays, dayToDate } = await import('@/lib/financeiro/dates');

  const hoje = clinicToday();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = async (nome: string, segment: 'ESTETICA' | 'ODONTOLOGIA') => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `pr_${nome}_${suffix}`, name: `PR ${nome}`, slug: `pr-${nome}-${suffix}`, segment, settings: { privacy: { ...NEW_CLINIC_PRIVACY } } } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), complimentary: true } });
    const pessoa = async (role: 'OWNER' | 'RECEPTIONIST') => {
      const clerkUserId = `user_pr_${nome}_${role}_${suffix}`;
      await prisma.user.create({ data: { tenantId, clerkUserId, name: `${role} ${nome}`, email: `pr-${nome}-${role}-${suffix}@teste.local`.toLowerCase(), role } });
      return clerkUserId;
    };
    const dono = await pessoa('OWNER');
    const recepcao = await pessoa('RECEPTIONIST');
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    const paciente = await prisma.patient.create({
      data: { tenantId, controlNumber: 7, name: `Paciente ${nome}`, phoneEncrypted: encrypt('11987650000', process.env.ENCRYPTION_MASTER_KEY!, tenantId), lgpdConsentAt: new Date() },
    });
    const lab = await prisma.finContact.create({ data: { tenantId, name: `Lab ${nome}`, kind: 'LAB' } });
    return { tenantId, dono, recepcao, prof, paciente, lab };
  };
  const a = await clinica('a', 'ODONTOLOGIA');
  const b = await clinica('b', 'ODONTOLOGIA');
  const estetica = await clinica('estetica', 'ESTETICA');

  afterAll(async () => {
    for (const { tenantId } of [a, b, estetica]) {
      const t = { tenantId };
      await prisma.prostheticStage.deleteMany({ where: t });
      await prisma.patientFile.deleteMany({ where: t });
      await prisma.prostheticOrder.deleteMany({ where: t });
      await prisma.quoteItem.deleteMany({ where: { quote: t } });
      await prisma.quote.deleteMany({ where: t });
      await prisma.patientEvent.deleteMany({ where: t });
      await prisma.whatsAppMessage.deleteMany({ where: t });
      await prisma.appointment.deleteMany({ where: t });
      await prisma.auditLog.deleteMany({ where: t });
      await prisma.patient.deleteMany({ where: t });
      await prisma.professional.deleteMany({ where: t });
      await prisma.financialTitleAllocation.deleteMany({ where: t });
      await prisma.financialTitle.deleteMany({ where: t });
      await prisma.finContact.deleteMany({ where: t });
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
    enviar.mockClear();
    enviar.mockResolvedValue({ success: true });
  });

  const dados = (c = a, extra: object = {}) => ({ patientId: c.paciente.id, professionalId: c.prof.id, labId: c.lab.id as string | null, teeth: [11, 21], workType: 'COROA', workLabel: null, material: 'Zircônia', shade: 'A2', dueOn: null as string | null, notes: null, costCents: 45_000 as number | null, ...extra });
  const novo = async (extra: object = {}) => {
    const r = await saveOrder(dados(a, extra));
    if (!r.ok) throw new Error(r.message);
    return r.data.id;
  };
  const ver = async (id: string, today = hoje) => (await loadOrders(getTenantClient(a.tenantId), { where: { id }, showCost: true, today }))[0]!;
  const mover = async (id: string, to: string, extra: object = {}) => {
    const r = await moveOrder({ id, to, ...extra });
    if (!r.ok) throw new Error(r.message);
  };
  const horario = (status: 'SCHEDULED' | 'ATTENDED' = 'SCHEDULED', patientId = a.paciente.id, dias = 5) =>
    prisma.appointment.create({ data: { tenantId: a.tenantId, patientId, professionalId: a.prof.id, startTime: new Date(`${addDays(hoje, dias)}T14:00:00Z`), endTime: new Date(`${addDays(hoje, dias)}T15:00:00Z`), status } });

  it('vai e volta do laboratório quantas vezes precisar, com cada ida no histórico', async () => {
    const id = await novo();
    expect((await ver(id)).stage).toBe('TO_SEND');
    expect(await moveOrder({ id, to: 'AT_LAB' })).toMatchObject({ ok: false, message: expect.stringMatching(/prazo/) });
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 7) });
    await mover(id, 'TRY_IN');
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 14), note: 'Ajustar o contato' });
    await mover(id, 'TRY_IN');
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 20) });
    await mover(id, 'RETURNED');
    const o = await ver(id);
    expect(o.history.map((h) => h.stage)).toEqual(['TO_SEND', 'AT_LAB', 'TRY_IN', 'AT_LAB', 'TRY_IN', 'AT_LAB', 'RETURNED']);
    expect(o.history.filter((h) => h.stage === 'AT_LAB').map((h) => h.dueOn)).toEqual([7, 14, 20].map((d) => addDays(hoje, d)));
    expect(o.history[3]!.note).toBe('Ajustar o contato');
    expect(await moveOrder({ id, to: 'INSTALL_SCHEDULED' })).toMatchObject({ ok: false });
  });

  it('passou do prazo no laboratório: atrasado, com os dias; mudar o prazo corrige a ida atual', async () => {
    const id = await novo();
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 2) });
    expect((await ver(id)).late).toBe(0);
    expect((await ver(id, addDays(hoje, 5))).late).toBe(3);
    expect(await saveOrder(dados(a, { id, dueOn: addDays(hoje, 10) }))).toMatchObject({ ok: true });
    const o = await ver(id, addDays(hoje, 5));
    expect(o.late).toBe(0);
    expect(o.history.at(-1)!.dueOn).toBe(addDays(hoje, 10));
    // Trabalho lá dentro não fica sem laboratório nem prazo.
    expect(await saveOrder(dados(a, { id, dueOn: null }))).toMatchObject({ ok: false });
  });

  it('marcar a instalação na agenda muda o cartão; compareceu vira instalado; falta devolve', async () => {
    const id = await novo();
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 3) });
    const cedo = await horario();
    expect(await linkAppointment(id, cedo.id)).toMatchObject({ ok: false });
    await mover(id, 'RETURNED');
    const opcoes = await installOptions(id);
    expect(opcoes.ok && opcoes.data.map((x) => x.id)).toContain(cedo.id);

    const f = new FormData();
    const campos = { patientId: a.paciente.id, professionalId: a.prof.id, date: addDays(hoje, 9), startTime: '09:00', endTime: '09:30', type: 'PARTICULAR', status: 'SCHEDULED', prostheticOrderId: id };
    for (const [k, v] of Object.entries(campos)) f.set(k, v);
    const r = await createAppointment(null, f);
    expect(r).toMatchObject({ success: true });
    const marcado = await ver(id);
    expect(marcado.stage).toBe('INSTALL_SCHEDULED');
    expect(marcado.appointment).toMatchObject({ day: addDays(hoje, 9), time: '09:00' });

    const apptId = marcado.appointment!.id;
    await prisma.appointment.update({ where: { id: apptId }, data: { status: 'MISSED' } });
    expect((await ver(id)).stage).toBe('RETURNED');
    await prisma.appointment.update({ where: { id: apptId }, data: { status: 'ATTENDED' } });
    const instalado = await ver(id);
    expect(instalado.stage).toBe('INSTALLED');
    expect(instalado.history.at(-1)).toMatchObject({ stage: 'INSTALLED', auto: true });
  });

  it('um pedido inválido no formulário da agenda não estraga o agendamento', async () => {
    const f = new FormData();
    const campos = { patientId: a.paciente.id, professionalId: a.prof.id, date: addDays(hoje, 11), startTime: '10:00', endTime: '10:30', type: 'PARTICULAR', status: 'SCHEDULED', prostheticOrderId: 'nao-existe' };
    for (const [k, v] of Object.entries(campos)) f.set(k, v);
    expect(await createAppointment(null, f)).toMatchObject({ success: true });
  });

  it('a instalação só aceita horário do mesmo paciente', async () => {
    const id = await novo();
    await mover(id, 'RETURNED');
    const outro = await prisma.patient.create({ data: { tenantId: a.tenantId, controlNumber: 8, name: 'Outra pessoa', phoneEncrypted: 'x' } });
    const h = await horario('SCHEDULED', outro.id, 6);
    expect(await linkAppointment(id, h.id)).toMatchObject({ ok: false });
    expect((await ver(id)).stage).toBe('RETURNED');
  });

  it('avisa o paciente uma vez a cada volta, e só quando voltou', async () => {
    const id = await novo();
    expect(await notifyArrived(id)).toMatchObject({ ok: false });
    await mover(id, 'RETURNED');
    const dois = await Promise.all([notifyArrived(id), notifyArrived(id)]);
    expect(dois.filter((r) => r.ok)).toHaveLength(1);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar).toHaveBeenCalledWith(a.tenantId, a.paciente.id, 'Coroa');
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 4) });
    await mover(id, 'RETURNED');
    // O envio falhou: dá para tentar de novo.
    enviar.mockResolvedValueOnce({ success: false, error: 'prosthesis-unavailable' });
    expect(await notifyArrived(id)).toMatchObject({ ok: false, message: expect.stringMatching(/Aguardando a Meta/) });
    expect(await notifyArrived(id)).toMatchObject({ ok: true });
  });

  it('o custo vira uma conta a pagar só, sem o nome do paciente, e trava laboratório e custo', async () => {
    const id = await novo();
    const r = await Promise.all([createLabPayable(id, addDays(hoje, 30)), createLabPayable(id, addDays(hoje, 30))]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    const t = await prisma.financialTitle.findMany({ where: { tenantId: a.tenantId, contactId: a.lab.id } });
    expect(t).toHaveLength(1);
    expect(Number(t[0]!.amount)).toBe(450);
    expect(t[0]!.direction).toBe('PAYABLE');
    expect(t[0]!.description).toContain('ficha nº 7');
    expect(t[0]!.description).not.toContain(a.paciente.name);
    expect(await saveOrder(dados(a, { id, costCents: 50_000 }))).toMatchObject({ ok: false });
    expect(await saveOrder(dados(a, { id, labId: null }))).toMatchObject({ ok: false });
    expect(await saveOrder(dados(a, { id, shade: 'B1' }))).toMatchObject({ ok: true });
    expect(await cancelOrder(id, 'teste')).toMatchObject({ ok: false });
    // Conta cancelada no Financeiro destrava o pedido.
    await prisma.financialTitle.update({ where: { id: t[0]!.id }, data: { status: 'CANCELLED' } });
    expect(await cancelOrder(id, 'teste')).toMatchObject({ ok: true });
    expect((await boardOrders(getTenantClient(a.tenantId), hoje, true)).some((o) => o.id === id)).toBe(false);
    expect((await ver(id)).cancelled).toBe(true);
  });

  it('abre o pedido pelo item do orçamento aprovado, com paciente, dentes e trabalho', async () => {
    const q = await prisma.quote.create({ data: { tenantId: a.tenantId, number: 901, publicToken: `pr-${suffix}`, validUntil: dayToDate(addDays(hoje, 30)), patientId: a.paciente.id, professionalId: a.prof.id, status: 'ACCEPTED', subtotal: 1500, total: 1500, items: { create: { name: 'Faceta em porcelana', description: 'Dentes 11 e 21', unitPrice: 1500, total: 1500 } } }, include: { items: true } });
    const item = q.items[0]!.id;
    const db = getTenantClient(a.tenantId);
    expect(await orderPrefill(db, { item })).toMatchObject({ patient: { id: a.paciente.id }, professionalId: a.prof.id, quoteItemId: item, teeth: [11, 21], workType: 'FACETA' });
    expect(await saveOrder(dados(a, { quoteItemId: item }))).toMatchObject({ ok: true });
    await prisma.quote.update({ where: { id: q.id }, data: { status: 'SENT' } });
    expect(await orderPrefill(db, { item })).toMatchObject({ patient: null, quoteItemId: null });
    expect(await saveOrder(dados(a, { quoteItemId: item }))).toMatchObject({ ok: false });
    // Pelo odontograma: paciente e dentes no endereço, e o que não é dente fica de fora.
    expect(await orderPrefill(db, { paciente: a.paciente.id, dentes: '11,99,abc', trabalho: 'PONTE' })).toMatchObject({ teeth: [11], workType: 'PONTE' });
  });

  it('relatório por laboratório e exportação do paciente', async () => {
    const lab = await addLab({ name: 'Lab do relatório' });
    if (!lab.ok) throw new Error(lab.message);
    expect(await addLab({ name: 'LAB DO RELATÓRIO' })).toMatchObject({ ok: false });
    const id = await novo({ labId: lab.data.id, costCents: 30_000 });
    await mover(id, 'AT_LAB', { dueOn: addDays(hoje, 1) });
    await mover(id, 'RETURNED');
    const r = await labReportAction(hoje, hoje);
    expect(r.ok && r.data.rows.find((x) => x.labId === lab.data.id)).toMatchObject({ count: 1, avgDays: 0, late: 0, costCents: 30_000 });
    const x = await exportPatientData(a.tenantId, a.paciente.id);
    expect(x && 'proteses' in x && x.proteses?.length).toBeGreaterThan(0);
  });

  it('recepção sem prontuário, conta em leitura e clínica de estética não mexem em nada', async () => {
    const id = await novo();
    const antes = await prisma.prostheticStage.count({ where: { tenantId: a.tenantId } });

    logado = a.recepcao;
    expect(await saveOrder(dados())).toMatchObject({ ok: false });
    expect(await moveOrder({ id, to: 'RETURNED' })).toMatchObject({ ok: false });
    expect(await labReportAction(hoje, hoje)).toMatchObject({ ok: false });
    expect(await orderFiles(id)).toMatchObject({ ok: false });

    logado = a.dono;
    await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
    vi.stubEnv('PROTESE', 'todos');
    try {
      for (const r of [await saveOrder(dados()), await moveOrder({ id, to: 'RETURNED' }), await cancelOrder(id, ''), await addLab({ name: 'Não pode' }), await notifyArrived(id), await createLabPayable(id, hoje)]) expect(r).toMatchObject({ ok: false });
    } finally {
      vi.unstubAllEnvs();
      await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
    }
    expect(await prisma.prostheticStage.count({ where: { tenantId: a.tenantId } })).toBe(antes);

    expect(await hasProsthetics(estetica.tenantId)).toBe(false);
    logado = estetica.dono;
    expect(await saveOrder(dados(estetica))).toMatchObject({ ok: false, message: expect.stringMatching(/odontolog/i) });
    expect(await addLab({ name: 'Lab' })).toMatchObject({ ok: false });
  });

  it('nada atravessa de uma clínica para outra', async () => {
    const id = await novo();
    await mover(id, 'RETURNED');
    const h = await horario('SCHEDULED', a.paciente.id, 8);

    logado = b.dono;
    expect(await moveOrder({ id, to: 'TO_SEND' })).toMatchObject({ ok: false });
    expect(await saveOrder(dados(a, { id }))).toMatchObject({ ok: false });
    expect(await saveOrder({ ...dados(b), patientId: a.paciente.id })).toMatchObject({ ok: false });
    expect(await saveOrder({ ...dados(b), professionalId: a.prof.id })).toMatchObject({ ok: false });
    expect(await saveOrder({ ...dados(b), labId: a.lab.id })).toMatchObject({ ok: false });
    expect(await cancelOrder(id, '')).toMatchObject({ ok: false });
    expect(await orderFiles(id)).toMatchObject({ ok: false });
    expect(await installOptions(id)).toMatchObject({ ok: false });
    expect(await notifyArrived(id)).toMatchObject({ ok: false });
    expect(await createLabPayable(id, hoje)).toMatchObject({ ok: false });
    expect(await linkInstallation(b.tenantId, null, id, h.id)).toMatchObject({ ok: false });
    expect(enviar).not.toHaveBeenCalled();

    const dbB = getTenantClient(b.tenantId);
    expect(await boardOrders(dbB, hoje, true, id)).toEqual([]);
    expect((await orderOptions(dbB)).labs.map((l) => l.id)).toEqual([b.lab.id]);
    expect(await orderPrefill(dbB, { paciente: a.paciente.id })).toMatchObject({ patient: null });
    const r = await labReportAction(addDays(hoje, -30), hoje);
    expect(r.ok && r.data.rows).toEqual([]);
  });

  it('instalado sai do quadro depois de 90 dias e continua na ficha', async () => {
    const id = await novo();
    await mover(id, 'INSTALLED');
    const db = getTenantClient(a.tenantId);
    expect((await boardOrders(db, hoje, true)).some((o) => o.id === id)).toBe(true);
    await prisma.prostheticStage.updateMany({ where: { orderId: id }, data: { onDay: dayToDate(addDays(hoje, -91)) } });
    expect((await boardOrders(db, hoje, true)).some((o) => o.id === id)).toBe(false);
    expect((await boardOrders(db, hoje, true, id)).some((o) => o.id === id)).toBe(true);
    expect((await loadOrders(db, { where: { patientId: a.paciente.id }, showCost: false })).some((o) => o.id === id && o.costCents === null)).toBe(true);
  });
});
