import 'server-only';

import { randomBytes } from 'node:crypto';
import { getTenantClient, prisma, type TenantPrismaClient } from '@clinicaiq/db';
import { getTenantModules } from '@/lib/access';
import { googleAdsEnabled } from '@/lib/feature-flags';
import { rateLimit } from '@/lib/rate-limit';
import { googleAdsCredentials } from './google-ads-account';
import { googleSearch } from './google-ads-api';
import { parseGoogleRow } from './google-ads-rules';
import { clickCode, codeInText, type ClickParams } from './google-link-rules';
import { chave, loadProcedures, loadTopics } from './origin';
import { topicFor } from './origin-rules';
import { tagAdTopic } from './auto-tags';

/**
 * O link de WhatsApp dos anúncios do Google, com banco: a clínica pelo
 * endereço, o clique guardado com um código curto e, quando a mensagem com o
 * código chega, a campanha e o anúncio no lead. Regras puras em
 * `google-link-rules.ts`.
 */

/** Quanto tempo um clique espera a mensagem chegar. */
const CLICK_TTL_MS = 30 * 86_400_000;
/** Teto de cliques guardados por clínica por dia (o link é público). */
const MAX_PER_DAY = 3000;
/** O mesmo clique do Google (mesmo gclid) aberto de novo nesse prazo reaproveita o código. */
const SAME_CLICK_MS = 7 * 86_400_000;
/** Teto de cliques novos por endereço de internet por hora, em cada clínica. */
const MAX_PER_IP_HOUR = 30;

export interface GoogleLinkInfo {
  tenantId: string;
  name: string;
  displayPhone: string | null;
  /** Guarda o clique (a clínica tem o CRM e a novidade liberada). */
  track: boolean;
}

/** A clínica do link (/whatsapp/<endereço>) e o número do WhatsApp oficial dela. */
export async function googleLinkInfo(slug: string): Promise<GoogleLinkInfo | null> {
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) return null;
  const t = await prisma.tenant.findUnique({ where: { slug }, select: { id: true, name: true } });
  if (!t) return null;
  const conta = await getTenantClient(t.id).whatsAppCloudAccount.findFirst({
    where: { active: true, status: 'CONNECTED' },
    select: { displayPhone: true },
  });
  const [modules, liberado] = await Promise.all([getTenantModules(t.id), googleAdsEnabled(t.id)]);
  return { tenantId: t.id, name: t.name, displayPhone: conta?.displayPhone ?? null, track: modules.crm && liberado };
}

/**
 * Guarda o clique e devolve o código que vai na mensagem. Nunca derruba a página.
 * Recarregar a página (mesmo gclid) devolve o mesmo código, sem gravar outro.
 */
export async function recordGoogleClick(tenantId: string, p: ClickParams, now = new Date(), ip: string | null = null): Promise<string | null> {
  try {
    const db = getTenantClient(tenantId);
    if (p.gclid) {
      const mesmo = await db.googleAdClick.findFirst({
        where: { gclid: p.gclid, createdAt: { gte: new Date(now.getTime() - SAME_CLICK_MS) } },
        orderBy: { createdAt: 'desc' },
        select: { code: true },
      });
      if (mesmo) return mesmo.code;
    }
    // O link é público: um mesmo endereço de internet não enche a lista da clínica.
    if (ip && ip !== 'unknown' && !(await rateLimit(`gclick:${tenantId}:${ip}`, MAX_PER_IP_HOUR, 3_600_000)).ok) return null;
    const hoje = await db.googleAdClick.count({ where: { createdAt: { gte: new Date(now.getTime() - 86_400_000) } } });
    if (hoje >= MAX_PER_DAY) {
      // Uma linha no registro por hora, no máximo (sem nada da pessoa).
      if ((await rateLimit(`gclick-teto:${tenantId}`, 1, 3_600_000)).ok) console.error('[crm] teto diário de cliques do google atingido', { tenantId, teto: MAX_PER_DAY });
      return null;
    }
    // De vez em quando, apaga os cliques velhos que nunca viraram mensagem.
    if (Math.random() < 0.02) {
      await db.googleAdClick.deleteMany({ where: { usedAt: null, createdAt: { lt: new Date(now.getTime() - 4 * CLICK_TTL_MS) } } });
    }
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      const code = clickCode(randomBytes(8));
      try {
        await db.googleAdClick.create({ data: { tenantId, code, gclid: p.gclid, campaignId: p.campaignId, adId: p.adId, createdAt: now } });
        return code;
      } catch {
        // Código repetido na clínica: tenta outro.
      }
    }
    return null;
  } catch (e) {
    console.error('[crm] clique do google não foi guardado', e instanceof Error ? e.message : e);
    return null;
  }
}

/** O nome da campanha (e do anúncio) no Google Ads, se a clínica conectou. Nunca derruba nada. */
async function googleNames(tenantId: string, campaignId: string | null, adId: string | null): Promise<{ campaignName: string | null; adName: string | null; campaignId: string | null }> {
  const vazio = { campaignName: null, adName: null, campaignId };
  if (!campaignId && !adId) return vazio;
  try {
    const c = await googleAdsCredentials(tenantId);
    if (!c) return vazio;
    const query = adId
      ? `SELECT campaign.id, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adId}${campaignId ? ` AND campaign.id = ${campaignId}` : ''} LIMIT 1`
      : `SELECT campaign.id, campaign.name FROM campaign WHERE campaign.id = ${campaignId} LIMIT 1`;
    // A campanha é de uma das contas ligadas: procura em cada uma até achar.
    for (const conta of c.accounts) {
      const [row] = await googleSearch(c.accessToken, conta.customerId, conta.loginCustomerId, query).catch(() => []);
      if (!row) continue;
      const r = parseGoogleRow(row);
      return { campaignName: r.campaignName, adName: adId ? r.adName : null, campaignId: r.campaignId ?? campaignId };
    }
    return vazio;
  } catch {
    return vazio;
  }
}

/**
 * A primeira mensagem trouxe o código de um clique: o lead ganha a campanha e
 * o anúncio do Google (uma vez só, como na Meta), o assunto e a tag do assunto.
 * Devolve se gravou.
 */
export async function captureGoogleOrigin(db: TenantPrismaClient, tenantId: string, leadId: string, text: string, at: Date): Promise<boolean> {
  const code = codeInText(text);
  if (!code) return false;
  const clique = await db.googleAdClick.findFirst({
    where: { code, createdAt: { gte: new Date(at.getTime() - CLICK_TTL_MS) } },
    select: { id: true, campaignId: true, adId: true, usedAt: true },
  });
  if (!clique) return false;
  if (!clique.usedAt) await db.googleAdClick.updateMany({ where: { id: clique.id, usedAt: null }, data: { usedAt: at, leadId } });

  const lead = await db.lead.findFirst({ where: { id: leadId, originAt: null }, select: { id: true } });
  if (!lead) return false;

  const nomes = await googleNames(tenantId, clique.campaignId, clique.adId);
  const [topics, procedures] = await Promise.all([loadTopics(db), loadProcedures(db)]);
  const assunto = topicFor({
    forAd: clique.adId ? topics.get(chave('AD', clique.adId)) : null,
    forCampaign: nomes.campaignId ? topics.get(chave('CAMPAIGN', nomes.campaignId)) : null,
    names: [nomes.campaignName, nomes.adName],
    procedures,
  });

  const { count } = await db.lead.updateMany({
    where: { id: leadId, originAt: null },
    data: {
      originAt: at,
      originAdId: clique.adId,
      originCampaignId: nomes.campaignId,
      originCampaignName: nomes.campaignName,
      originAdName: nomes.adName,
      originTopic: assunto?.topic ?? null,
    },
  });
  if (!count) return false;
  if (assunto?.procedureId) {
    await db.lead.updateMany({ where: { id: leadId, interestProcedureId: null }, data: { interestProcedureId: assunto.procedureId } });
  }
  if (assunto?.topic) await tagAdTopic(db, tenantId, [leadId], assunto.topic);
  const campanha = nomes.campaignName ? ` (campanha “${nomes.campaignName.slice(0, 120)}”)` : '';
  await db.leadActivity.create({
    data: { tenantId, leadId, type: 'NOTE', actorId: null, data: { text: `Veio do anúncio do Google${campanha}.` } },
  });
  return true;
}
