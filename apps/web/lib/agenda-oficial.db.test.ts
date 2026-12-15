import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';
process.env.META_APP_SECRET = 'segredo-de-teste';

/**
 * Os avisos da agenda pela API oficial, numa clínica SEM o CRM: os modelos vão
 * para a Meta ao conectar, o lembrete sai pelo modelo aprovado com os botões, e
 * o toque em Confirmar confirma a consulta.
 */

type Chamada = { url: string; body: Record<string, unknown> | null };

/** Uma Meta de mentira: guarda o que recebeu e responde o básico. */
function metaFalsa() {
  const chamadas: Chamada[] = [];
  let n = 0;
  const fetchFalso = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : null;
    chamadas.push({ url, body });
    if (url.includes('/message_templates') && init?.method !== 'GET' && body) {
      return new Response(JSON.stringify({ id: `T${++n}`, status: 'PENDING', category: 'UTILITY' }));
    }
    if (url.includes('/messages')) return new Response(JSON.stringify({ messages: [{ id: `wamid.${++n}` }] }));
    return new Response(JSON.stringify({ display_phone_number: '+55 11 3000-0000', verified_name: 'Clínica Oficial', success: true }));
  });
  return { chamadas, fetchFalso };
}

describe.skipIf(!process.env.DATABASE_URL)('avisos da agenda pela API oficial (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { connectManual } = await import('./cloud-account-admin');
  const { submitAgendaTemplate, approvedAgendaTemplate } = await import('./agenda-templates-sync');
  const { dispatchAppointmentMessage } = await import('./whatsapp');
  const { POST } = await import('@/app/api/webhooks/meta/route');
  const { sendDueReminders } = await import('./reminder-sweep');
  const { resolveAppointmentByPhone } = await import('./whatsapp');
  const { clinicToday } = await import('./tz');
  const { addDays, format, parseISO } = await import('date-fns');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `agof_${suffix}`, name: 'Clínica Oficial', slug: `agof-${suffix}` } });
  const user = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Dona', email: `d-${suffix}@teste.local`, role: 'OWNER' } });
  const profissional = await prisma.professional.create({ data: { tenantId: tenant.id, name: 'Dra. Paula' } });
  const telefone = `1198${String(Date.now()).slice(-7)}`;
  const paciente = await prisma.patient.create({
    data: {
      tenantId: tenant.id,
      controlNumber: 1,
      name: 'Maria Aparecida',
      phoneEncrypted: encrypt(telefone, process.env.ENCRYPTION_MASTER_KEY!, tenant.id),
      lgpdConsentAt: new Date(),
    },
  });
  const amanha = new Date(Date.now() + 26 * 3_600_000);
  const consulta = await prisma.appointment.create({
    data: { tenantId: tenant.id, patientId: paciente.id, professionalId: profissional.id, startTime: amanha, endTime: new Date(amanha.getTime() + 30 * 60_000) },
  });
  const pn = String(Date.now()).slice(-12);
  const waba = `9${String(Date.now()).slice(-10)}`;

  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    const t = { tenantId: tenant.id };
    await prisma.chatMessage.deleteMany({ where: t });
    await prisma.conversation.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.leadActivity.deleteMany({ where: t });
    await prisma.lead.deleteMany({ where: t });
    await prisma.lostReason.deleteMany({ where: t });
    await prisma.pipelineStage.deleteMany({ where: t });
    await prisma.pipeline.deleteMany({ where: t });
    await prisma.whatsAppMessage.deleteMany({ where: t });
    await prisma.appointmentReschedule.deleteMany({ where: t });
    await prisma.appointment.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
    await prisma.professional.deleteMany({ where: t });
    await prisma.messageTemplate.deleteMany({ where: t });
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.whatsAppSession.deleteMany({ where: t });
    await prisma.whatsAppCloudAccount.deleteMany({ where: t });
    await prisma.user.deleteMany({ where: t });
    await prisma.tenant.delete({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  const webhook = async (corpo: unknown) => {
    const raw = JSON.stringify(corpo);
    const sig = 'sha256=' + createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex');
    return POST(new Request('http://localhost/api/webhooks/meta', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sig } }));
  };

  it('ao conectar, os dois avisos vão para a Meta com os botões Confirmar e Reagendar', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    expect(await connectManual(tenant.id, user.id, { token: 'TOKEN', phoneNumberId: pn, wabaId: waba })).toEqual({ ok: true });

    const criados = meta.chamadas.filter((c) => c.url.includes('/message_templates') && c.body);
    expect(criados.map((c) => c.body?.name)).toEqual(['dc_agendamento_1', 'dc_lembrete_1']);
    expect(criados[1].body).toMatchObject({ category: 'UTILITY', language: 'pt_BR' });
    const componentes = criados[1].body?.components as { type: string; text?: string; buttons?: unknown }[];
    expect(componentes[0].text).toMatch(/^Olá, \{\{1\}\}!/);
    expect(componentes[1]).toEqual({ type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Confirmar' }, { type: 'QUICK_REPLY', text: 'Reagendar' }] });

    const salvos = await prisma.messageTemplate.findMany({ where: { tenantId: tenant.id }, orderBy: { name: 'asc' } });
    expect(salvos.map((s) => [s.name, s.purpose, s.status])).toEqual([
      ['dc_agendamento_1', 'APPOINTMENT_CREATED', 'PENDING'],
      ['dc_lembrete_1', 'APPOINTMENT_REMINDER', 'PENDING'],
    ]);
  });

  it('sem modelo aprovado, o lembrete não sai e o histórico diz por quê', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    const r = await dispatchAppointmentMessage(consulta.id, 'reminder');
    expect(r).toMatchObject({ success: false, error: 'template-pending' });
    expect(meta.chamadas.filter((c) => c.url.includes('/messages'))).toHaveLength(0);
    const linha = await prisma.whatsAppMessage.findFirst({ where: { tenantId: tenant.id }, orderBy: { createdAt: 'desc' } });
    expect(linha).toMatchObject({ status: 'FAILED', templateName: 'appointment_confirmation' });
    expect(linha?.errorMessage).toContain('Aguardando a Meta');
    await prisma.whatsAppMessage.deleteMany({ where: { tenantId: tenant.id } });
  });

  it('a Meta aprova pelo webhook (vem pela conta, sem número)', async () => {
    const t = await prisma.messageTemplate.findFirstOrThrow({ where: { tenantId: tenant.id, purpose: 'APPOINTMENT_REMINDER' } });
    const res = await webhook({
      object: 'whatsapp_business_account',
      entry: [{ id: waba, changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: t.externalId, message_template_name: t.name, reason: 'NONE' } }] }],
    });
    expect(res.status).toBe(200);
    expect(await approvedAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER')).toMatchObject({ name: 'dc_lembrete_1' });
  });

  it('o lembrete sai pelo modelo aprovado, com as variáveis na ordem e o payload dos botões', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    const r = await dispatchAppointmentMessage(consulta.id, 'reminder');
    expect(r.success).toBe(true);

    const envio = meta.chamadas.find((c) => c.url.includes(`${pn}/messages`));
    const template = envio?.body?.template as { name: string; components: { type: string; parameters: { text?: string; payload?: string }[] }[] };
    expect(envio?.body?.to).toBe(`55${telefone}`);
    expect(template.name).toBe('dc_lembrete_1');
    expect(template.components[0].parameters[0].text).toBe('Maria');
    expect(template.components.slice(1).map((c) => c.parameters[0].payload)).toEqual(['confirm', 'reschedule']);

    const linha = await prisma.whatsAppMessage.findFirst({ where: { tenantId: tenant.id, direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' } });
    expect(linha?.status).toBe('SENT');
    expect(linha?.content).toContain('Olá, Maria!');
    expect(linha?.content).toContain('Dra. Paula (consulta)');
  });

  it('o paciente toca em Confirmar: a consulta é confirmada, mesmo sem o CRM, e só uma vez', async () => {
    const corpo = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: waba,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: pn },
                messages: [{ from: `55${telefone}`, id: `wamid.resp.${suffix}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { text: 'Confirmar', payload: 'confirm' } }],
              },
            },
          ],
        },
      ],
    };
    expect((await webhook(corpo)).status).toBe(200);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: consulta.id } })).status).toBe('CONFIRMED');
    // A Meta reenviou o mesmo evento: não registra a resposta de novo.
    await webhook(corpo);
    expect(await prisma.whatsAppMessage.count({ where: { tenantId: tenant.id, direction: 'INBOUND' } })).toBe(1);
  });

  it('status de entrega da Meta chega no histórico da agenda', async () => {
    const linha = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: tenant.id, direction: 'OUTBOUND', status: 'SENT' } });
    await webhook({
      object: 'whatsapp_business_account',
      entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: pn }, statuses: [{ id: linha.externalId, status: 'read', recipient_id: `55${telefone}` }] } }] }],
    });
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: linha.id } })).status).toBe('READ');
    // O "entregue" atrasado não apaga o "lida".
    await webhook({
      object: 'whatsapp_business_account',
      entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: pn }, statuses: [{ id: linha.externalId, status: 'delivered', recipient_id: `55${telefone}` }] } }] }],
    });
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: linha.id } })).status).toBe('READ');
  });

  it('texto só muda a consulta quando é resposta curta ao próprio aviso, e nunca cancela', async () => {
    const aviso = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: tenant.id, direction: 'OUTBOUND', externalId: { not: null } } });
    const texto = (id: string, body: string, contexto?: string) =>
      webhook({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: waba,
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: pn },
                  messages: [
                    {
                      from: `55${telefone}`,
                      id: `wamid.${id}.${suffix}`,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'text',
                      text: { body },
                      ...(contexto ? { context: { from: pn, id: contexto } } : {}),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
    const situacao = async () => (await prisma.appointment.findUniqueOrThrow({ where: { id: consulta.id } })).status;
    expect(await situacao()).toBe('CONFIRMED');
    await texto('t1', 'não quero cancelar', aviso.externalId!);
    await texto('t2', 'cancelar', aviso.externalId!);
    await texto('t3', '2');
    await texto('t4', '2', 'wamid.outra-mensagem');
    expect(await situacao()).toBe('CONFIRMED');
    await texto('t5', '2', aviso.externalId!);
    expect(await situacao()).toBe('RESCHEDULED');
    await prisma.appointment.update({ where: { id: consulta.id }, data: { status: 'CONFIRMED' } });
    await prisma.whatsAppMessage.deleteMany({ where: { tenantId: tenant.id, direction: 'INBOUND', externalId: `wamid.t5.${suffix}` } });
  });

  it('a Meta aceitou e depois falhou: o motivo fica no aviso, em português', async () => {
    const linha = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: tenant.id, direction: 'OUTBOUND', externalId: { not: null } } });
    // Aceita e ainda não entregue (falha depois de lida não volta atrás).
    await prisma.whatsAppMessage.update({ where: { id: linha.id }, data: { status: 'SENT' } });
    await webhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: waba,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: pn },
                statuses: [{ id: linha.externalId, status: 'failed', recipient_id: `55${telefone}`, errors: [{ code: 131042, title: 'Business eligibility payment issue' }] }],
              },
            },
          ],
        },
      ],
    });
    const depois = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: linha.id } });
    expect(depois.status).toBe('FAILED');
    expect(depois.errorMessage).toMatch(/forma de pagamento/);
    // A conta segue "conectada": a agenda precisa avisar que os lembretes não saem.
    const { getWhatsAppHealth } = await import('./whatsapp');
    // Os outros avisos deste teste são de antes do recusado.
    await prisma.whatsAppMessage.updateMany({ where: { tenantId: tenant.id, id: { not: linha.id }, direction: 'OUTBOUND', status: { in: ['DELIVERED', 'READ'] } }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const saude = await getWhatsAppHealth(tenant.id);
    expect(saude.problem).toMatch(/não estão saindo/);
    expect(saude.help?.href).toBe('/ajuda/conectar-whatsapp');
    // Este paciente escreveu há pouco: o aviso para ele sai de graça e não prova
    // que o cartão foi cadastrado. O alerta continua.
    const aviso = { tenantId: tenant.id, direction: 'OUTBOUND' as const, templateName: 'x', content: 'x', status: 'DELIVERED' as const, createdAt: new Date(Date.now() + 1000) };
    const escreveu = await prisma.whatsAppMessage.create({ data: { tenantId: tenant.id, patientId: paciente.id, direction: 'INBOUND', content: 'oi', status: 'DELIVERED' } });
    const gratis = await prisma.whatsAppMessage.create({ data: { ...aviso, patientId: paciente.id } });
    expect((await getWhatsAppHealth(tenant.id)).problem).toMatch(/não estão saindo/);
    // Nem uma resposta solta da clínica, que não é aviso.
    const solta = await prisma.whatsAppMessage.create({ data: { ...aviso, templateName: null, patientId: paciente.id } });
    expect((await getWhatsAppHealth(tenant.id)).problem).toMatch(/não estão saindo/);
    // Chegou um aviso para quem não tinha escrito: esse a Meta cobrou. O alerta some.
    const quieto = await prisma.patient.create({ data: { tenantId: tenant.id, controlNumber: 987654, name: 'Paciente Quieto', phoneEncrypted: 'x', lgpdConsentAt: new Date() } });
    const pago = await prisma.whatsAppMessage.create({ data: { ...aviso, patientId: quieto.id } });
    expect((await getWhatsAppHealth(tenant.id)).problem).toBeNull();
    await prisma.whatsAppMessage.deleteMany({ where: { id: { in: [escreveu.id, gratis.id, solta.id, pago.id] } } });
    await prisma.patient.delete({ where: { id: quieto.id } });
  });

  it('lista de modelos: os da agenda em uso primeiro, marcados', async () => {
    const { listTemplateRows } = await import('./whatsapp-templates');
    const rows = await listTemplateRows(tenant.id);
    expect(rows.length).toBeGreaterThan(0);
    const emUso = rows.filter((r) => r.inUse);
    expect(emUso.every((r) => r.purpose && r.status === 'APPROVED')).toBe(true);
    expect(rows.slice(0, emUso.length)).toEqual(emUso);
  });

  it('texto novo vira versão nova; o mesmo texto não vai de novo; texto fora das regras nem sai', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    const texto = 'Oi {nome}! Lembrete: {data} às {hora} na {clinica}. Responda pelos botões.';
    expect(await submitAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER', texto)).toEqual({ ok: true, submitted: true });
    expect(await submitAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER', texto)).toEqual({ ok: true, submitted: false });
    expect(meta.chamadas.filter((c) => c.body?.name === 'dc_lembrete_2')).toHaveLength(1);
    // Enquanto a versão 2 está em análise, continua saindo a 1.
    expect(await approvedAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER')).toMatchObject({ name: 'dc_lembrete_1' });
    expect(await submitAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER', '{nome}, até amanhã')).toMatchObject({ ok: false });
  });
  it('botões escolhidos pela clínica: o Cancelar vai junto, e só mudar os botões já é versão nova', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    const texto = 'Oi {nome}! Lembrete: {data} às {hora} na {clinica}. Responda pelos botões.';
    const botoes = [
      { payload: 'confirm' as const, text: 'Vou sim' },
      { payload: 'cancel' as const, text: 'Não vou poder' },
    ];
    expect(await submitAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER', texto, undefined, botoes)).toEqual({ ok: true, submitted: true });
    const criado = meta.chamadas.find((c) => c.body?.name === 'dc_lembrete_3');
    expect((criado?.body?.components as { buttons?: unknown }[])[1]).toEqual({
      type: 'BUTTONS',
      buttons: [{ type: 'QUICK_REPLY', text: 'Vou sim' }, { type: 'QUICK_REPLY', text: 'Não vou poder' }],
    });
    expect(await submitAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER', texto, undefined, botoes)).toEqual({ ok: true, submitted: false });

    const t = await prisma.messageTemplate.findFirstOrThrow({ where: { tenantId: tenant.id, name: 'dc_lembrete_3' } });
    await webhook({
      object: 'whatsapp_business_account',
      entry: [{ id: waba, changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: t.externalId, message_template_name: t.name, reason: 'NONE' } }] }],
    });
    expect(await approvedAgendaTemplate(tenant.id, 'APPOINTMENT_REMINDER')).toMatchObject({ name: 'dc_lembrete_3', buttons: botoes });
  });

  it('lembretes nos dias que a clínica escolheu, cada um uma vez só', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    await prisma.whatsAppSession.create({ data: { tenantId: tenant.id, reminderDays: [7, 1], notifyOnCreate: true } });
    const dia = (n: number) => format(addDays(parseISO(clinicToday()), n), 'yyyy-MM-dd');
    const marcar = (n: number, criadaHa: number) =>
      prisma.appointment.create({
        data: {
          tenantId: tenant.id,
          patientId: paciente.id,
          professionalId: profissional.id,
          startTime: new Date(`${dia(n)}T15:00:00.000Z`),
          endTime: new Date(`${dia(n)}T15:30:00.000Z`),
          createdAt: new Date(Date.now() - criadaHa * 3_600_000),
        },
      });
    const semana = await marcar(7, 48);
    const amanha = await marcar(1, 48);
    const emTresDias = await marcar(3, 48);
    const recemMarcada = await marcar(7, 1);

    const rodadas = await sendDueReminders({ tenantId: tenant.id });
    expect(rodadas.map((r) => [r.days, r.sent])).toEqual([[7, 1], [1, 1]]);

    const lembretes = await prisma.whatsAppMessage.findMany({
      where: { tenantId: tenant.id, appointmentId: { in: [semana.id, amanha.id, emTresDias.id, recemMarcada.id] } },
      select: { appointmentId: true, reminderDays: true, status: true },
    });
    expect(lembretes).toHaveLength(2);
    expect(lembretes.find((l) => l.appointmentId === semana.id)).toMatchObject({ reminderDays: 7, status: 'SENT' });
    expect(lembretes.find((l) => l.appointmentId === amanha.id)).toMatchObject({ reminderDays: 1, status: 'SENT' });

    // A paciente tocou em Confirmar há pouco (janela de 24 horas aberta): saiu
    // como mensagem comum com os botões escolhidos, grátis, sem passar pelo modelo.
    const envio = meta.chamadas.find((c) => c.url.includes(`${pn}/messages`));
    expect(envio?.body?.type).toBe('interactive');
    const acao = (envio?.body?.interactive as { action: { buttons: { reply: { id: string; title: string } }[] } }).action;
    expect(acao.buttons.map((b) => b.reply)).toEqual([
      { id: 'confirm', title: 'Vou sim' },
      { id: 'cancel', title: 'Não vou poder' },
    ]);

    // No dia seguinte (ou se o cron rodar de novo), não repete.
    expect((await sendDueReminders({ tenantId: tenant.id })).map((r) => r.sent)).toEqual([0, 0]);

    // Remarcada depois do lembrete: o de antes falava do horário velho, sai de novo.
    await prisma.whatsAppMessage.updateMany({ where: { appointmentId: amanha.id }, data: { createdAt: new Date(Date.now() - 60_000) } });
    await prisma.appointment.update({ where: { id: amanha.id }, data: { startTime: new Date(`${dia(1)}T16:00:00.000Z`), endTime: new Date(`${dia(1)}T16:30:00.000Z`) } });
    await prisma.appointmentReschedule.create({
      data: {
        tenantId: tenant.id,
        appointmentId: amanha.id,
        patientId: paciente.id,
        fromStart: amanha.startTime,
        fromEnd: amanha.endTime,
        toStart: new Date(`${dia(1)}T16:00:00.000Z`),
        toEnd: new Date(`${dia(1)}T16:30:00.000Z`),
      },
    });
    expect((await sendDueReminders({ tenantId: tenant.id })).map((r) => [r.days, r.sent])).toEqual([[7, 0], [1, 1]]);
    expect((await sendDueReminders({ tenantId: tenant.id })).map((r) => r.sent)).toEqual([0, 0]);

    // Envio que ficou "enviando" parado (a função caiu no meio) é tentado de novo.
    await prisma.whatsAppMessage.updateMany({
      where: { appointmentId: semana.id },
      data: { status: 'PENDING', createdAt: new Date(Date.now() - 11 * 60_000) },
    });
    expect((await sendDueReminders({ tenantId: tenant.id })).map((r) => [r.days, r.sent])).toEqual([[7, 1], [1, 0]]);
  }, 30_000);

  it('o paciente toca em Cancelar: a consulta é desmarcada', async () => {
    const alvo = await resolveAppointmentByPhone(`55${telefone}`, tenant.id);
    expect(alvo).toBeTruthy();
    await webhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: waba,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: pn },
                messages: [{ from: `55${telefone}`, id: `wamid.cancel.${suffix}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { text: 'Não vou poder', payload: 'cancel' } }],
              },
            },
          ],
        },
      ],
    });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: alvo! } })).status).toBe('CANCELLED');
  });
  it('com o CRM, o lembrete só aparece na conversa de quem já é do CRM, com os botões', async () => {
    const meta = metaFalsa();
    vi.stubGlobal('fetch', meta.fetchFalso);
    await prisma.subscription.create({
      data: { tenantId: tenant.id, tier: 'PROFISSIONAL', status: 'ACTIVE', currentPeriodEnd: new Date('2099-01-01'), crmEnabled: true },
    });
    const dia = format(addDays(parseISO(clinicToday()), 2), 'yyyy-MM-dd');
    const marcar = (hora: string) =>
      prisma.appointment.create({
        data: {
          tenantId: tenant.id,
          patientId: paciente.id,
          professionalId: profissional.id,
          startTime: new Date(`${dia}T${hora}:00.000Z`),
          endTime: new Date(`${dia}T${hora.replace(':00', ':30')}:00.000Z`),
        },
      });

    // Paciente que só agendou na clínica: o lembrete sai, mas não abre conversa no CRM.
    expect((await dispatchAppointmentMessage((await marcar('10:00')).id, 'reminder', { reminderDays: 2 })).success).toBe(true);
    expect(await prisma.chatMessage.count({ where: { tenantId: tenant.id, origin: 'AUTOMATION' } })).toBe(0);
    expect(await prisma.conversation.count({ where: { tenantId: tenant.id } })).toBe(0);

    // Com um negócio aberto no CRM, o lembrete aparece na conversa dele.
    const { getTenantClient } = await import('@clinicaiq/db');
    const { ensureDefaultPipeline } = await import('@/crm/pipeline');
    const { phoneHash } = await import('@/crm/phone');
    await ensureDefaultPipeline(getTenantClient(tenant.id), tenant.id);
    const entrada = await prisma.pipelineStage.findFirstOrThrow({ where: { tenantId: tenant.id, role: 'NEW', pipeline: { name: 'Captação' } } });
    await prisma.lead.create({
      data: {
        tenantId: tenant.id,
        title: 'Avaliação',
        name: 'Paciente',
        stageId: entrada.id,
        patientId: paciente.id,
        phoneEncrypted: encrypt(telefone, process.env.ENCRYPTION_MASTER_KEY!, tenant.id),
        phoneHash: phoneHash(telefone, tenant.id),
      },
    });
    expect((await dispatchAppointmentMessage((await marcar('11:00')).id, 'reminder', { reminderDays: 2 })).success).toBe(true);

    const msg = await prisma.chatMessage.findFirstOrThrow({ where: { tenantId: tenant.id, origin: 'AUTOMATION' } });
    expect(msg).toMatchObject({ direction: 'OUTBOUND', status: 'SENT' });
    expect(msg.externalId).toMatch(/^wamid\./);
    expect(msg.buttons).toEqual([
      { id: 'confirm', title: 'Vou sim' },
      { id: 'cancel', title: 'Não vou poder' },
    ]);
    const conversa = await prisma.conversation.findUniqueOrThrow({ where: { id: msg.conversationId } });
    // Paciente conhecido: a conversa já nasce ligada a ele, fora da Entrada, e sem "não lida".
    expect(conversa).toMatchObject({ patientId: paciente.id, status: 'ACTIVE', unreadCount: 0 });
  });
});
