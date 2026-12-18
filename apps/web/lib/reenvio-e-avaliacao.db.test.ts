import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let logado: string | null = null;
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: logado }) }));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';
process.env.META_APP_SECRET = 'segredo-de-teste';

/**
 * Fase 6: o reenvio da confirmação para quem não respondeu e o convite para
 * avaliar no Google. As datas são de 2030 para não esbarrar no relógio real.
 */
describe.skipIf(!process.env.DATABASE_URL)('reenvio da confirmação e avaliação no Google (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { sealToken } = await import('./cloud-account');
  const { submitAgendaTemplate } = await import('./agenda-templates-sync');
  const { submitClinicTemplate } = await import('./clinic-templates-sync');
  const { DEFAULT_REVIEW_TEXT } = await import('./clinic-templates');
  const { sendConfirmationResends, resendsSince } = await import('./confirmation-resend-server');
  const { inviteToReview, reviewCandidates, reviewState, sendReviewInvites } = await import('./review-invites-server');
  const { applyAppointmentResponse, applyMessageStatus, PATIENT_WROTE } = await import('./whatsapp');
  const { POST } = await import('@/app/api/webhooks/meta/route');
  const { getResendSettings, getReviewSettings, saveResendRules, saveReviewSettings } = await import('@/app/(app)/configuracoes/followup-actions');
  const { askReviewAction } = await import('@/app/(app)/agenda/review-actions');
  const { listConfirmations } = await import('@/app/(app)/agenda/operacao-actions');
  const { exportPatientData } = await import('./patient-lgpd');
  const { runReport } = await import('./agenda-reports-server');

  const s = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const LINK = 'https://g.page/r/Teste/review';
  let seq = 0;

  const clinica = async (nome: string) => {
    const tenant = await prisma.tenant.create({ data: { clerkOrgId: `f6_${nome}_${s}`, name: `Clínica ${nome}`, slug: `f6-${nome}-${s}` } });
    const tenantId = tenant.id;
    await prisma.subscription.create({ data: { tenantId, tier: 'CLINICA', status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
    await prisma.whatsAppSession.create({ data: { tenantId, resendRules: [{ when: 'AFTER', hours: 24 }, { when: 'BEFORE', hours: 3 }], notifyReview: true } });
    const phoneNumberId = `${Date.now()}${++seq}`;
    await prisma.whatsAppCloudAccount.create({ data: { tenantId, wabaId: `w${phoneNumberId}`, phoneNumberId, accessTokenEncrypted: sealToken('token-falso', tenantId), active: true, status: 'CONNECTED' } });
    const unidade = await prisma.clinicUnit.create({ data: { tenantId, name: `Unidade ${nome}`, googleReviewUrl: LINK } });
    const prof = await prisma.professional.create({ data: { tenantId, name: `Dra ${nome}` } });
    const dono = `user_f6_${nome}_${s}`;
    await prisma.user.create({ data: { tenantId, clerkUserId: dono, name: `Dona ${nome}`, email: `f6-${nome}-${s}@teste.local`.toLowerCase(), role: 'OWNER' } });
    return { tenantId, phoneNumberId, unitId: unidade.id, profId: prof.id, dono };
  };

  let mandadas: { name: string; params: string[]; to: string }[] = [];
  const ligaMeta = () => {
    mandadas = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const b = init?.body ? JSON.parse(String(init.body)) : null;
        if (url.includes('/message_templates')) return new Response(JSON.stringify({ id: `T${s}${++seq}`, status: 'PENDING' }));
        if (url.includes('/messages')) {
          mandadas.push({ name: b.template?.name, to: b.to, params: b.template?.components?.[0]?.parameters?.map((p: { text: string }) => p.text) ?? [] });
          return new Response(JSON.stringify({ messages: [{ id: `wamid.${s}.${++seq}` }] }));
        }
        return new Response('{}');
      }),
    );
  };
  ligaMeta();

  const a = await clinica('A');
  const b = await clinica('B');
  for (const c of [a, b]) {
    await submitAgendaTemplate(c.tenantId, 'APPOINTMENT_REMINDER', 'Oi {nome}! Lembrete: {data} às {hora} na {clinica}. Responda pelos botões.');
    await submitClinicTemplate(c.tenantId, 'REVIEW', DEFAULT_REVIEW_TEXT);
    await prisma.messageTemplate.updateMany({ where: { tenantId: c.tenantId }, data: { status: 'APPROVED' } });
  }

  type C = typeof a;
  const paciente = (c: C, nome: string, extra: Record<string, unknown> = {}) => {
    const n = ++seq;
    const fone = `1197${1_000_000 + n}`;
    return prisma.patient.create({ data: { tenantId: c.tenantId, controlNumber: n, name: nome, phoneEncrypted: encrypt(fone, process.env.ENCRYPTION_MASTER_KEY!, c.tenantId), ...extra } }).then((p) => ({ id: p.id, fone }));
  };
  const agenda = (c: C, patientId: string, inicio: string, extra: Record<string, unknown> = {}) =>
    prisma.appointment.create({ data: { tenantId: c.tenantId, patientId, professionalId: c.profId, startTime: new Date(inicio), endTime: new Date(Date.parse(inicio) + 3_600_000), ...extra } });
  /** A mensagem que pediu a confirmação, como o lembrete do dia a dia. */
  const pediu = (c: C, ag: { id: string; patientId: string }, quando: string, extra: Record<string, unknown> = {}) =>
    prisma.whatsAppMessage.create({ data: { tenantId: c.tenantId, patientId: ag.patientId, appointmentId: ag.id, direction: 'OUTBOUND', templateName: 'appointment_confirmation', content: 'x', status: 'DELIVERED', createdAt: new Date(quando), ...extra } });

  /** Uma rodada do relógio no instante dado. A linha do envio ganha a mesma hora. */
  const rodada = async (c: C, quando: string) => {
    const now = new Date(quando);
    const antes = new Date();
    mandadas = [];
    const r = await sendConfirmationResends(now, { tenantId: c.tenantId, budgetMs: 30_000 });
    await prisma.whatsAppMessage.updateMany({ where: { tenantId: c.tenantId, resendStep: { not: null }, createdAt: { gte: antes, lt: new Date('2029-01-01') } }, data: { createdAt: now } });
    return { ...r, mandadas: mandadas.length };
  };

  const INICIO = '2030-12-18T15:00:00Z'; // 15h no relógio da clínica
  const PEDIU = '2030-12-16T13:00:00Z'; // quarta, 10h
  const DEPOIS_24H = '2030-12-17T13:00:30Z';
  const ANTES_3H = '2030-12-18T15:00:30Z'; // 12h na clínica

  beforeEach(() => {
    ligaMeta();
    logado = null;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    const t = { tenantId: { in: [a.tenantId, b.tenantId] } };
    await prisma.confirmationResend.deleteMany({ where: t });
    await prisma.reviewInvite.deleteMany({ where: t });
    await prisma.whatsAppMessage.deleteMany({ where: t });
    await prisma.appointmentReschedule.deleteMany({ where: t });
    await prisma.appointment.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
  });
  afterAll(async () => {
    const t = { tenantId: { in: [a.tenantId, b.tenantId] } };
    await prisma.messageTemplate.deleteMany({ where: t });
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.chatMessage.deleteMany({ where: t });
    await prisma.conversation.deleteMany({ where: t });
    await prisma.professional.deleteMany({ where: t });
    await prisma.clinicUnit.deleteMany({ where: t });
    await prisma.whatsAppCloudAccount.deleteMany({ where: t });
    await prisma.whatsAppSession.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.user.deleteMany({ where: t });
    await prisma.tenant.deleteMany({ where: { id: { in: [a.tenantId, b.tenantId] } } });
    await prisma.$disconnect();
  });

  describe('reenvio', () => {
    it('manda os dois reenvios na hora certa, um de cada vez, e para', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO);
      await pediu(a, ag, PEDIU);
      expect(await rodada(a, '2030-12-17T12:50:00Z')).toMatchObject({ sent: 0, mandadas: 0 });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 1, failed: 0, mandadas: 1 });
      expect(mandadas[0].name).toMatch(/^dc_lembrete_/);
      // O minuto seguinte não repete.
      expect(await rodada(a, '2030-12-17T13:01:30Z')).toMatchObject({ sent: 0, mandadas: 0 });
      expect(await rodada(a, ANTES_3H)).toMatchObject({ sent: 1 });
      expect(await rodada(a, '2030-12-18T15:02:00Z')).toMatchObject({ sent: 0 });
      const linhas = await prisma.whatsAppMessage.findMany({ where: { tenantId: a.tenantId, resendStep: { not: null } }, orderBy: { createdAt: 'asc' } });
      expect(linhas.map((l) => [l.resendStep, l.status, l.appointmentId])).toEqual([[1, 'SENT', ag.id], [2, 'SENT', ag.id]]);
      expect(await resendsSince(a.tenantId, new Date('2030-12-01T00:00:00Z'))).toBe(2);
      expect(await resendsSince(b.tenantId, new Date('2030-12-01T00:00:00Z'))).toBe(0);
    });

    it('dois relógios ao mesmo tempo mandam uma mensagem só', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO);
      await pediu(a, ag, PEDIU);
      const now = new Date(DEPOIS_24H);
      const r = await Promise.all([1, 2, 3].map(() => sendConfirmationResends(now, { tenantId: a.tenantId, budgetMs: 30_000 })));
      expect(r.reduce((n, x) => n + x.sent, 0)).toBe(1);
      expect(mandadas).toHaveLength(1);
      expect(await prisma.confirmationResend.count({ where: { tenantId: a.tenantId } })).toBe(1);
    });

    it('confirmou, cancelou, faltou ou a recepção mexeu: não sai', async () => {
      for (const status of ['CONFIRMED', 'CANCELLED', 'ATTENDED', 'MISSED'] as const) {
        const ag = await agenda(a, (await paciente(a, `Paciente ${status}`)).id, INICIO, { status });
        await pediu(a, ag, PEDIU);
      }
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0, mandadas: 0 });
    });

    it('o botão Reagendar do paciente para o reenvio', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO);
      await pediu(a, ag, PEDIU);
      expect(await applyAppointmentResponse(ag.id, { buttonReplyId: 'reschedule', tenantId: a.tenantId, externalId: `wamid.r.${s}` })).toBe(true);
      await prisma.whatsAppMessage.updateMany({ where: { tenantId: a.tenantId, direction: 'INBOUND' }, data: { createdAt: new Date('2030-12-16T14:00:00Z') } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
    });

    it('resposta com as próprias palavras também para, sem guardar o texto, e aparece em Confirmações', async () => {
      const p = await paciente(a, 'Ana Souza');
      const ag = await agenda(a, p.id, INICIO);
      await pediu(a, ag, PEDIU);
      const raw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{ id: 'x', changes: [{ field: 'messages', value: { metadata: { phone_number_id: a.phoneNumberId }, messages: [{ from: `55${p.fone}`, id: `wamid.livre.${s}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'vou sim, obrigada!' } }] } }] }],
      });
      const manda = () => POST(new Request('http://localhost/api/webhooks/meta', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex') } }));
      expect((await manda()).status).toBe(200);
      await manda(); // a Meta repete o aviso quando a resposta demora
      const linhas = await prisma.whatsAppMessage.findMany({ where: { tenantId: a.tenantId, direction: 'INBOUND' } });
      expect(linhas.map((l) => [l.patientId, l.appointmentId, l.content])).toEqual([[p.id, null, PATIENT_WROTE]]);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: ag.id } })).status).toBe('SCHEDULED');
      await prisma.whatsAppMessage.updateMany({ where: { id: linhas[0].id }, data: { createdAt: new Date('2030-12-16T14:00:00Z') } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
      logado = a.dono;
      const [linha] = await listConfirmations({ from: '2030-12-18', to: '2030-12-18', status: 'todos' } as Parameters<typeof listConfirmations>[0]);
      expect(linha).toMatchObject({ id: ag.id, whatsapp: 'respondeu' });
    });

    it('remarcou: o pedido antigo não vale, e o horário novo começa do zero', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO, { status: 'RESCHEDULED' });
      await pediu(a, ag, '2030-12-14T13:00:00Z');
      await prisma.confirmationResend.create({ data: { tenantId: a.tenantId, appointmentId: ag.id, startTime: new Date('2030-12-16T15:00:00Z'), step: 1, sent: true, createdAt: new Date('2030-12-15T13:00:00Z') } });
      await prisma.appointmentReschedule.create({ data: { tenantId: a.tenantId, appointmentId: ag.id, patientId: ag.patientId, fromStart: new Date('2030-12-16T15:00:00Z'), fromEnd: new Date('2030-12-16T16:00:00Z'), toStart: new Date(INICIO), toEnd: ag.endTime, createdAt: new Date('2030-12-16T12:00:00Z') } });
      expect(await rodada(a, '2030-12-15T13:00:30Z')).toMatchObject({ sent: 0 });
      await pediu(a, ag, PEDIU);
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 1 });
    });

    it('só sai se o pedido chegou a sair, e nunca para quem pediu para parar', async () => {
      const falhou = await agenda(a, (await paciente(a, 'Falhou')).id, INICIO);
      await pediu(a, falhou, PEDIU, { status: 'FAILED' });
      const parou = await agenda(a, (await paciente(a, 'Parou', { whatsappOptOut: true })).id, INICIO);
      await pediu(a, parou, PEDIU);
      await agenda(a, (await paciente(a, 'Sem Pedido')).id, INICIO);
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0, mandadas: 0 });
    });

    it('a Meta recusou: não insiste, e o motivo aparece em Confirmações', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO);
      await pediu(a, ag, PEDIU);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 131042, message: 'Business eligibility payment issue' } }), { status: 400 })));
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0, failed: 1 });
      expect(await rodada(a, '2030-12-17T13:05:00Z')).toMatchObject({ sent: 0, failed: 0 });
      logado = a.dono;
      const [linha] = await listConfirmations({ from: '2030-12-18', to: '2030-12-18', status: 'todos' } as Parameters<typeof listConfirmations>[0]);
      expect(linha.resends).toHaveLength(1);
      expect(linha.resends[0]).toMatchObject({ step: 1, status: 'falhou' });
      expect(linha.resends[0].error).toMatch(/A Meta recusou/);
    });

    it('função desligada, lembrete desligado, texto sem aprovação ou conta só leitura: nada sai', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, INICIO);
      await pediu(a, ag, PEDIU);
      const w = { tenantId: a.tenantId };
      await prisma.subscription.updateMany({ where: w, data: { complimentary: false } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
      vi.stubEnv('REENVIO_CONFIRMACAO', 'todos');
      await prisma.subscription.updateMany({ where: w, data: { status: 'SUSPENDED', currentPeriodEnd: new Date('2020-01-01') } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
      await prisma.subscription.updateMany({ where: w, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
      await prisma.whatsAppSession.updateMany({ where: w, data: { notifyReminder: false } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
      await prisma.whatsAppSession.updateMany({ where: w, data: { notifyReminder: true } });
      await prisma.messageTemplate.updateMany({ where: { ...w, purpose: 'APPOINTMENT_REMINDER' }, data: { status: 'PENDING' } });
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 0 });
      await prisma.messageTemplate.updateMany({ where: w, data: { status: 'APPROVED' } });
      expect(mandadas).toHaveLength(0);
      expect(await rodada(a, DEPOIS_24H)).toMatchObject({ sent: 1 });
    });

    it('a tela salva, recusa o que não vale e não grava em conta só leitura', async () => {
      const ler = () => prisma.whatsAppSession.findUniqueOrThrow({ where: { tenantId: b.tenantId }, select: { resendRules: true } });
      const original = (await ler()).resendRules;
      expect(await saveResendRules([])).toMatchObject({ ok: false });
      logado = b.dono;
      expect(await getResendSettings()).toMatchObject({ rules: original, reminderOn: true, waiting: null });
      expect(await saveResendRules([5, 6, 7, 8].map((hours) => ({ when: 'BEFORE' as const, hours })))).toMatchObject({ ok: false });
      expect(await saveResendRules([{ when: 'BEFORE', hours: 5 }])).toEqual({ ok: true });
      expect((await ler()).resendRules).toEqual([{ when: 'BEFORE', hours: 5 }]);
      expect(await saveResendRules([])).toEqual({ ok: true });
      expect((await ler()).resendRules).toBeNull();
      vi.stubEnv('REENVIO_CONFIRMACAO', 'todos');
      vi.stubEnv('AVALIACAO_GOOGLE', 'todos');
      await prisma.subscription.updateMany({ where: { tenantId: b.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
      expect(await saveResendRules([{ when: 'BEFORE', hours: 5 }])).toMatchObject({ ok: false });
      expect(await saveReviewSettings({ links: [], on: false, afterHours: 3, everyMonths: 6 })).toMatchObject({ ok: false });
      expect((await ler()).resendRules).toBeNull();
      await prisma.subscription.updateMany({ where: { tenantId: b.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
      await prisma.whatsAppSession.update({ where: { tenantId: b.tenantId }, data: { resendRules: original ?? [] } });
    });
  });

  describe('avaliação no Google', () => {
    // Atendimento das 10h às 11h na clínica; 3 horas depois são 14h (17h em UTC).
    const ATENDEU = '2030-12-18T10:00:00Z';
    const HORA_DO_CONVITE = new Date('2030-12-18T17:00:30Z');
    const sozinho = (c: C, now = HORA_DO_CONVITE) => sendReviewInvites(now, { tenantId: c.tenantId, budgetMs: 30_000 });

    it('vai sozinho depois das horas escolhidas, com o link da unidade, uma vez só', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, ATENDEU, { status: 'ATTENDED' });
      expect(await sozinho(a, new Date('2030-12-18T16:30:00Z'))).toEqual({ sent: 0, failed: 0 });
      const r = await Promise.all([sozinho(a), sozinho(a)]);
      expect(r[0].sent + r[1].sent).toBe(1);
      expect(mandadas).toHaveLength(1);
      expect(mandadas[0].params).toEqual(['Ana', 'Clínica A', LINK]);
      expect(await prisma.reviewInvite.findMany({ where: { tenantId: a.tenantId }, select: { appointmentId: true, source: true, sent: true } })).toEqual([{ appointmentId: ag.id, source: 'AUTO', sent: true }]);
      expect(await sozinho(a)).toEqual({ sent: 0, failed: 0 });
    });

    it('nunca para falta, cancelado, marcado, quem pediu para parar ou paciente inativo', async () => {
      for (const status of ['MISSED', 'CANCELLED', 'SCHEDULED', 'CONFIRMED'] as const) {
        const ag = await agenda(a, (await paciente(a, `P ${status}`)).id, ATENDEU, { status });
        expect(await inviteToReview(a.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE)).toMatchObject({ ok: false });
      }
      for (const extra of [{ whatsappOptOut: true }, { active: false }]) {
        const ag = await agenda(a, (await paciente(a, 'Não Pode', extra)).id, ATENDEU, { status: 'ATTENDED' });
        expect(await inviteToReview(a.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE)).toMatchObject({ ok: false });
      }
      expect(await reviewCandidates(a.tenantId, HORA_DO_CONVITE)).toEqual([]);
      expect(await sozinho(a)).toEqual({ sent: 0, failed: 0 });
      expect(mandadas).toHaveLength(0);
    });

    it('um convite a cada 6 meses por paciente, pelo botão também', async () => {
      const p = await paciente(a, 'Ana Souza');
      const antes = await agenda(a, p.id, '2030-09-01T10:00:00Z', { status: 'ATTENDED' });
      const agora = await agenda(a, p.id, ATENDEU, { status: 'ATTENDED' });
      expect(await inviteToReview(a.tenantId, antes.id, 'MANUAL', null, new Date('2030-09-01T17:00:00Z'))).toEqual({ ok: true });
      expect(await sozinho(a)).toEqual({ sent: 0, failed: 0 });
      expect(await inviteToReview(a.tenantId, agora.id, 'MANUAL', null, HORA_DO_CONVITE)).toMatchObject({ ok: false, message: expect.stringMatching(/há pouco tempo/) });
      expect(await inviteToReview(a.tenantId, agora.id, 'MANUAL', null, new Date('2031-03-02T17:00:00Z'))).toEqual({ ok: true });
    });

    it('convite que não chegou não conta, e o botão pode tentar de novo', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, ATENDEU, { status: 'ATTENDED' });
      expect(await inviteToReview(a.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE)).toEqual({ ok: true });
      const linha = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: a.tenantId, templateName: 'review_invite' } });
      await applyMessageStatus(linha.externalId!, 'failed', 'Sem forma de pagamento', a.tenantId);
      expect(await reviewState(a.tenantId, { id: ag.id, status: 'ATTENDED', unitId: null, patientId: ag.patientId }, HORA_DO_CONVITE)).toMatchObject({ invite: { status: 'FAILED' }, problem: null });
      expect(await inviteToReview(a.tenantId, ag.id, 'AUTO', null, HORA_DO_CONVITE)).toMatchObject({ ok: false });
      expect(await inviteToReview(a.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE)).toEqual({ ok: true });
      expect(mandadas).toHaveLength(2);
    });

    it('uma clínica não convida pelo atendimento da outra', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, ATENDEU, { status: 'ATTENDED' });
      expect(await inviteToReview(b.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE)).toMatchObject({ ok: false });
      expect(await reviewCandidates(b.tenantId, HORA_DO_CONVITE)).toEqual([]);
      expect(await prisma.reviewInvite.count({ where: { tenantId: b.tenantId } })).toBe(0);
      logado = b.dono;
      expect(await saveReviewSettings({ links: [{ id: a.unitId, url: 'https://g.page/r/Outro/review' }], on: false, afterHours: 3, everyMonths: 6 })).toMatchObject({ ok: false });
      expect((await prisma.clinicUnit.findUniqueOrThrow({ where: { id: a.unitId } })).googleReviewUrl).toBe(LINK);
    });

    it('o botão respeita a permissão e a conta só leitura', async () => {
      const ag = await agenda(a, (await paciente(a, 'Ana Souza')).id, ATENDEU, { status: 'ATTENDED' });
      expect(await askReviewAction(ag.id)).toMatchObject({ ok: false });
      logado = a.dono;
      vi.stubEnv('AVALIACAO_GOOGLE', 'todos');
      await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'SUSPENDED', complimentary: false, currentPeriodEnd: new Date('2020-01-01') } });
      expect(await askReviewAction(ag.id)).toMatchObject({ ok: false });
      expect(await sozinho(a)).toEqual({ sent: 0, failed: 0 });
      expect(await prisma.reviewInvite.count({ where: { tenantId: a.tenantId } })).toBe(0);
      await prisma.subscription.updateMany({ where: { tenantId: a.tenantId }, data: { status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
      expect(await askReviewAction(ag.id)).toEqual({ ok: true });
    });

    it('a tela guarda o link de cada unidade e não liga sem link', async () => {
      logado = b.dono;
      const base = { afterHours: 5, everyMonths: 12 };
      expect(await saveReviewSettings({ links: [{ id: b.unitId, url: 'https://exemplo.com' }], on: false, ...base })).toMatchObject({ ok: false });
      expect(await saveReviewSettings({ links: [{ id: b.unitId, url: '' }], on: true, ...base })).toMatchObject({ ok: false });
      expect(await saveReviewSettings({ links: [{ id: b.unitId, url: 'g.page/r/B/review' }], on: true, ...base })).toEqual({ ok: true });
      expect(await getReviewSettings()).toMatchObject({ units: [{ id: b.unitId, url: 'https://g.page/r/B/review' }], on: true, ...base, waiting: null });
      expect(await saveReviewSettings({ links: [], on: true, afterHours: 0, everyMonths: 6 })).toMatchObject({ ok: false });
    });

    it('relatório por unidade e cópia dos dados do paciente', async () => {
      const p = await paciente(a, 'Ana Souza');
      const ag = await agenda(a, p.id, ATENDEU, { status: 'ATTENDED' });
      await inviteToReview(a.tenantId, ag.id, 'MANUAL', null, HORA_DO_CONVITE);
      const linha = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: a.tenantId, templateName: 'review_invite' } });
      await applyMessageStatus(linha.externalId!, 'read', null, a.tenantId);
      const filtro = { from: '2030-12-18', to: '2030-12-18' } as Parameters<typeof runReport>[2];
      expect((await runReport(a.tenantId, 'avaliacoes', filtro)).rows).toEqual([['Unidade A', 1, 1, 1, 100, 0]]);
      expect((await runReport(a.tenantId, 'avaliacoes', { ...filtro, from: '2030-12-19', to: '2030-12-19' })).rows).toEqual([]);
      expect((await runReport(b.tenantId, 'avaliacoes', filtro)).rows).toEqual([]);
      expect(JSON.stringify(await exportPatientData(a.tenantId, p.id))).toContain('convitesParaAvaliarNoGoogle');
    });
  });
});
