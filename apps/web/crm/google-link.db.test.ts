import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
process.env.ENCRYPTION_MASTER_KEY ??= 'unit-test-master-key-not-a-real-secret';

describe.skipIf(!process.env.DATABASE_URL)('link de WhatsApp do Google (banco)', async () => {
  const { prisma, getTenantClient } = await import('@clinicaiq/db');
  const { ensureDefaultPipeline } = await import('./pipeline');
  const { ingestChat } = await import('./chat-ingest');
  const { afterInbound } = await import('./inbound');
  const { recordGoogleClick, googleLinkInfo } = await import('./google-link');
  const { googleMessage } = await import('./google-link-rules');
  const { googleLeadEvents, adLeadEvents } = await import('./ads-report');
  const { adOrigins } = await import('./origin');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tenant = await prisma.tenant.create({ data: { clerkOrgId: `gl_${suffix}`, name: 'Clínica Google', slug: `gl-${suffix}` } });
  const db = getTenantClient(tenant.id);
  await ensureDefaultPipeline(db, tenant.id);

  let seq = 0;
  async function chega(phone: string, text: string) {
    const r = await ingestChat(tenant.id, {
      externalId: `GL${suffix}${seq++}`,
      direction: 'INBOUND',
      origin: 'CONTACT',
      phone,
      contactName: 'Ana Prado',
      kind: 'TEXT',
      text,
      at: new Date(),
    });
    if (!r.recorded) throw new Error('não gravou');
    await afterInbound(tenant.id, r.conversationId, r.messageId, { skipBot: true });
    const c = await db.conversation.findFirst({ where: { id: r.conversationId }, select: { leadId: true } });
    return db.lead.findFirst({
      where: { id: c!.leadId! },
      include: { tags: { include: { tag: true } }, activities: true },
    });
  }

  afterAll(async () => {
    const t = { tenantId: tenant.id };
    await prisma.googleAdClick.deleteMany({ where: t });
    await prisma.chatMessage.deleteMany({ where: t });
    await prisma.conversation.deleteMany({ where: t });
    await prisma.automationRun.deleteMany({ where: t });
    await prisma.leadTagOnLead.deleteMany({ where: t });
    await prisma.leadTag.deleteMany({ where: t });
    await prisma.leadTask.deleteMany({ where: t });
    await prisma.leadActivity.deleteMany({ where: t });
    await prisma.lead.deleteMany({ where: t });
    await prisma.lostReason.deleteMany({ where: t });
    await prisma.pipelineStage.deleteMany({ where: t });
    await prisma.pipeline.deleteMany({ where: t });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  });

  it('a clínica é achada pelo endereço; sem WhatsApp conectado, não há número', async () => {
    const info = await googleLinkInfo(tenant.slug);
    expect(info).toMatchObject({ tenantId: tenant.id, name: 'Clínica Google', displayPhone: null });
    expect(await googleLinkInfo('nao-existe-esta-clinica')).toBeNull();
    expect(await googleLinkInfo('../x')).toBeNull();
  });

  it('clique com código: o lead entra como Google, com a campanha, o anúncio e a nota', async () => {
    const code = await recordGoogleClick(tenant.id, { gclid: 'Cj0KCQiAteste123', campaignId: '23456789012', adId: '700000000001' });
    expect(code).toMatch(/^[A-Z2-9]{5}$/);

    const lead = await chega('5511955550101', googleMessage(code));
    expect(lead?.source).toBe('GOOGLE');
    expect(lead?.originCampaignId).toBe('23456789012');
    expect(lead?.originAdId).toBe('700000000001');
    expect(lead?.originAt).not.toBeNull();
    expect(lead?.activities.some((a) => a.type === 'NOTE' && /anúncio do Google/.test((a.data as { text: string }).text))).toBe(true);

    const clique = await db.googleAdClick.findFirst({ where: { code: code! } });
    expect(clique?.usedAt).not.toBeNull();
    expect(clique?.leadId).toBe(lead?.id);
  });

  it('recarregar a página com o mesmo gclid devolve o mesmo código; um endereço só não enche a lista', async () => {
    const p = { gclid: `Cj0KCQiArecarrega${tenant.id}`, campaignId: '23456789012', adId: '700000000001' };
    const primeiro = await recordGoogleClick(tenant.id, p);
    expect(await recordGoogleClick(tenant.id, p)).toBe(primeiro);
    expect(await db.googleAdClick.count({ where: { gclid: p.gclid } })).toBe(1);

    const ip = `203.0.113.${Math.floor(Math.random() * 200)}-${tenant.id}`;
    const codigos = [];
    for (let i = 0; i < 31; i++) codigos.push(await recordGoogleClick(tenant.id, { ...p, gclid: `${p.gclid}-${i}` }, new Date(), ip));
    expect(codigos.slice(0, 30).every((c) => c !== null)).toBe(true);
    expect(codigos[30]).toBeNull();
    await prisma.$executeRaw`DELETE FROM "rate_limits" WHERE "key" LIKE ${`gclick:${tenant.id}:%`}`;
    await db.googleAdClick.deleteMany({ where: { gclid: { startsWith: p.gclid } } });
  }, 30_000);

  it('sem o código, "vi o anúncio no Google" ainda marca a origem, sem campanha', async () => {
    const lead = await chega('5511955550102', googleMessage(null));
    expect(lead?.source).toBe('GOOGLE');
    expect(lead?.originCampaignId).toBeNull();
  });

  it('a aba Google conta os leads do Google por campanha; a aba Meta não', async () => {
    const agora = new Date();
    const r = { from: new Date(agora.getTime() - 86_400_000), to: new Date(agora.getTime() + 86_400_000) };
    const ev = await googleLeadEvents(tenant.id, r);
    const leads = ev.filter((e) => e.kind === 'lead');
    expect(leads.reduce((s, e) => s + e.n, 0)).toBe(2);
    expect(leads.find((e) => e.campaignId === '23456789012')).toMatchObject({ adId: '700000000001', n: 1 });
    expect(await adLeadEvents(tenant.id, r)).toEqual([]);
    // A lista de anúncios da Meta (assunto de cada anúncio) não mostra os do Google.
    expect(await adOrigins(tenant.id)).toEqual([]);
  });
});
