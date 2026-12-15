import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';
process.env.META_APP_SECRET = 'segredo-de-teste';
process.env.CRON_SECRET = 'relogio-de-teste';

/**
 * Orçamento, aniversário e campanhas pela API oficial: só saem com texto
 * aprovado, só para quem aceita, e cada pessoa recebe uma vez.
 */
describe.skipIf(!process.env.DATABASE_URL)('modelos da clínica pela API oficial (banco)', async () => {
  const { prisma, encrypt } = await import('@clinicaiq/db');
  const { sealToken } = await import('./cloud-account');
  const { submitClinicTemplate, campaignTexts } = await import('./clinic-templates-sync');
  const { createCampaign, runCampaigns, campaignDelivery } = await import('./campaigns');
  const { dispatchBirthdayMessage, dispatchQuoteMessage, applyMessageStatus } = await import('./whatsapp');
  const { DEFAULT_QUOTE_TEXT } = await import('./clinic-templates');
  const { clinicToday } = await import('./tz');
  const { POST } = await import('@/app/api/webhooks/meta/route');
  const { GET: aniversarios } = await import('@/app/api/cron/aniversarios/route');
  const key = process.env.ENCRYPTION_MASTER_KEY!;

  const s = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const numeroId = String(Date.now());
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `cp_${s}`, name: 'Clínica Teste', slug: `cp-${s}` } });
  const outra = await prisma.tenant.create({ data: { clerkOrgId: `cp2_${s}`, name: 'Outra', slug: `cp2-${s}` } });
  await prisma.subscription.create({ data: { tenantId: tenant.id, tier: 'CLINICA', status: 'ACTIVE', complimentary: true, currentPeriodEnd: new Date('2099-01-01') } });
  await prisma.whatsAppSession.create({ data: { tenantId: tenant.id, notifyBirthday: true } });
  await prisma.whatsAppCloudAccount.create({
    data: { tenantId: tenant.id, wabaId: `w${numeroId}`, phoneNumberId: numeroId, accessTokenEncrypted: sealToken('token-falso', tenant.id), active: true, status: 'CONNECTED' },
  });
  let n = 0;
  const tel = () => `1198${String(1_000_000 + Math.floor(Math.random() * 8_999_999))}`;
  const paciente = async (nome: string, extra: Record<string, unknown> = {}, tenantId = tenant.id) => {
    const fone = tel();
    const p = await prisma.patient.create({
      data: { tenantId, controlNumber: ++n, name: nome, phoneEncrypted: encrypt(fone, key, tenantId), marketingConsentAt: new Date(), ...extra },
    });
    return { ...p, fone };
  };
  const ana = await paciente('Ana Souza');
  const bia = await paciente('Bia Lima');
  const semAceite = await paciente('Sem Aceite', { marketingConsentAt: null });
  const parou = await paciente('Parou', { whatsappOptOut: true });
  const deFora = await paciente('De Fora', {}, outra.id);

  let mandadas: { to: string; name?: string; params: string[]; text?: string }[] = [];
  let erroNoEnvio: number | null = null;
  beforeEach(() => {
    mandadas = [];
    erroNoEnvio = null;
    let i = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const b = init?.body ? JSON.parse(String(init.body)) : null;
        if (url.includes('/message_templates')) return new Response(JSON.stringify({ id: `T${s}${++i}${Math.random()}`, status: 'PENDING' }));
        if (url.includes('/messages')) {
          if (erroNoEnvio) return new Response(JSON.stringify({ error: { code: erroNoEnvio, message: 'x' } }), { status: 400 });
          mandadas.push({ to: b.to, name: b.template?.name, params: b.template?.components?.[0]?.parameters?.map((p: { text: string }) => p.text) ?? [], text: b.text?.body });
          return new Response(JSON.stringify({ messages: [{ id: `wamid.${s}.${++i}.${Math.random()}` }] }));
        }
        return new Response('{}');
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    const t = { tenantId: { in: [tenant.id, outra.id] } };
    // O "sair" também abriu uma conversa no CRM.
    await prisma.chatMessage.deleteMany({ where: t });
    await prisma.conversation.deleteMany({ where: t });
    await prisma.lead.deleteMany({ where: t });
    await prisma.pipelineStage.deleteMany({ where: t });
    await prisma.pipeline.deleteMany({ where: t });
    await prisma.campaignRecipient.deleteMany({ where: t });
    await prisma.campaign.deleteMany({ where: t });
    await prisma.whatsAppMessage.deleteMany({ where: t });
    await prisma.messageTemplate.deleteMany({ where: t });
    await prisma.quote.deleteMany({ where: t });
    await prisma.auditLog.deleteMany({ where: t });
    await prisma.patient.deleteMany({ where: t });
    await prisma.whatsAppCloudAccount.deleteMany({ where: t });
    await prisma.whatsAppSession.deleteMany({ where: t });
    await prisma.subscription.deleteMany({ where: t });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, outra.id] } } });
    await prisma.$disconnect();
  });

  const aprovar = (purpose: string) => prisma.messageTemplate.updateMany({ where: { tenantId: tenant.id, purpose }, data: { status: 'APPROVED' } });
  const modeloDeCampanha = async () => (await campaignTexts(tenant.id))[0].id;

  it('manda o texto para a Meta uma vez só', async () => {
    const texto = 'Oi, {nome}! A {clinica} tem horários nesta semana.';
    expect(await submitClinicTemplate(tenant.id, 'CAMPAIGN', texto)).toEqual({ ok: true, submitted: true });
    expect(await submitClinicTemplate(tenant.id, 'CAMPAIGN', texto)).toEqual({ ok: true, submitted: false });
    const t = await prisma.messageTemplate.findFirstOrThrow({ where: { tenantId: tenant.id, purpose: 'CAMPAIGN' } });
    expect(t).toMatchObject({ name: 'dc_campanha_1', category: 'MARKETING', status: 'PENDING', body: 'Oi, {{1}}! A {{2}} tem horários nesta semana.' });
  });

  it('sem aprovação, a campanha não sai', async () => {
    const r = await createCampaign(tenant.id, null, { name: 'Cedo demais', templateId: await modeloDeCampanha(), patientIds: [ana.id] });
    expect(r.ok).toBe(false);
    expect(await prisma.campaign.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it('aprovada: só quem aceita e é da clínica, uma vez cada, mesmo com duas rodadas juntas', async () => {
    await aprovar('CAMPAIGN');
    const templateId = await modeloDeCampanha();
    const r = await createCampaign(tenant.id, null, { name: 'Semana', templateId, patientIds: [ana.id, bia.id, bia.id, semAceite.id, parou.id, deFora.id] });
    expect(r).toMatchObject({ ok: true, queued: 2 });
    expect(await createCampaign(tenant.id, null, { name: 'Semana', templateId, patientIds: [ana.id] })).toMatchObject({ ok: false });
    await Promise.all([runCampaigns(new Date(), { tenantId: tenant.id }), runCampaigns(new Date(), { tenantId: tenant.id })]);
    await runCampaigns(new Date(), { tenantId: tenant.id });
    expect(mandadas.map((m) => m.params).sort()).toEqual([['Ana', 'Clínica Teste'], ['Bia', 'Clínica Teste']]);
    const c = await prisma.campaign.findFirstOrThrow({ where: { tenantId: tenant.id, name: 'Semana' } });
    expect(c).toMatchObject({ status: 'DONE', sent: 2, failed: 0, total: 2 });

    // A Meta recusa depois (sem forma de pagamento): a tela não pode dizer que chegou.
    const msg = await prisma.whatsAppMessage.findFirstOrThrow({ where: { tenantId: tenant.id, patientId: ana.id, templateName: `campanha_${c.id}` } });
    await applyMessageStatus(msg.externalId!, 'failed', 'Falta forma de pagamento', tenant.id);
    expect((await campaignDelivery(tenant.id, [c.id])).get(c.id)).toMatchObject({ refused: 1, reason: 'Falta forma de pagamento' });
  });

  it('a pessoa parou pelo WhatsApp (131050): falha e fica fora das próximas', async () => {
    const caio = await paciente('Caio');
    await createCampaign(tenant.id, null, { name: 'Parou no meio', templateId: await modeloDeCampanha(), patientIds: [caio.id] });
    erroNoEnvio = 131050;
    await runCampaigns(new Date(), { tenantId: tenant.id });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: caio.id } })).whatsappOptOut).toBe(true);
    expect(await prisma.campaign.findFirstOrThrow({ where: { tenantId: tenant.id, name: 'Parou no meio' } })).toMatchObject({ status: 'DONE', sent: 0, failed: 1 });
  });

  it('reserva perdida: não manda de novo', async () => {
    const dora = await paciente('Dora');
    const r = await createCampaign(tenant.id, null, { name: 'Caiu', templateId: await modeloDeCampanha(), patientIds: [dora.id] });
    if (!r.ok) throw new Error(r.message);
    await prisma.campaignRecipient.updateMany({ where: { campaignId: r.campaignId }, data: { sentAt: new Date(Date.now() - 20 * 60_000) } });
    await runCampaigns(new Date(), { tenantId: tenant.id });
    expect(mandadas).toHaveLength(0);
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: r.campaignId } })).toMatchObject({ status: 'DONE', failed: 1 });
  });

  it('orçamento: sem texto aprovado explica; aprovado sai com valor e link', async () => {
    const q = await prisma.quote.create({
      data: { tenantId: tenant.id, patientId: ana.id, number: 1, publicToken: `tok_${s}`, subtotal: 100, total: 100, validUntil: new Date('2099-01-01'), status: 'SENT' },
    });
    expect((await dispatchQuoteMessage(q.id)).success).toBe(false);
    await submitClinicTemplate(tenant.id, 'QUOTE_SENT', DEFAULT_QUOTE_TEXT);
    await aprovar('QUOTE_SENT');
    expect((await dispatchQuoteMessage(q.id)).success).toBe(true);
    expect(mandadas[0].name).toBe('dc_orcamento_1');
    expect(mandadas[0].params[4]).toContain(`/orcamento/tok_${s}`);
    expect(await prisma.whatsAppMessage.findFirst({ where: { tenantId: tenant.id, quoteId: q.id, status: 'SENT', templateName: 'quote_sent' } })).not.toBeNull();

    // Paciente acabou de escrever: vai como mensagem comum, que não paga modelo.
    await prisma.whatsAppMessage.create({ data: { tenantId: tenant.id, patientId: ana.id, direction: 'INBOUND', content: 'oi', status: 'DELIVERED' } });
    await dispatchQuoteMessage(q.id);
    expect(mandadas[1].name).toBeUndefined();
    expect(mandadas[1].text).toContain(`/orcamento/tok_${s}`);
  });

  it('aniversário: o cron manda uma vez, só com o texto aprovado e para quem aceita', async () => {
    const hoje = clinicToday();
    const nasc = new Date(`1990${hoje.slice(4)}T00:00:00.000Z`);
    const eva = await paciente('Eva Dias', { birthDate: nasc });
    await paciente('Sem Parabéns', { birthDate: nasc, birthdayMessages: false });
    expect(await dispatchBirthdayMessage(eva.id)).toMatchObject({ success: false });
    const rodar = () => aniversarios(new Request('http://x/', { headers: { authorization: 'Bearer relogio-de-teste' } }));
    await submitClinicTemplate(tenant.id, 'BIRTHDAY', 'Feliz aniversário, {nome}! Um abraço da {clinica} para você.');
    await rodar();
    expect(mandadas).toHaveLength(0);
    await aprovar('BIRTHDAY');
    await rodar();
    await rodar();
    expect(mandadas.filter((m) => m.name === 'dc_aniversario_1').map((m) => m.params[0])).toEqual(['Eva']);
  });

  it('paciente escreve "sair": fica fora das campanhas', async () => {
    const corpo = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: `w${numeroId}`, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: numeroId, display_phone_number: '55' }, contacts: [], messages: [{ from: `55${bia.fone}`, id: `wamid.in.${s}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Sair' } }] } }] }],
    });
    const r = await POST(new Request('http://x/', { method: 'POST', body: corpo, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'segredo-de-teste').update(corpo).digest('hex')}` } }));
    expect(r.status).toBe(200);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: bia.id } })).whatsappOptOut).toBe(true);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: ana.id } })).whatsappOptOut).toBe(false);
  });
});
