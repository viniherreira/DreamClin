import 'server-only';

import { prisma, Prisma } from '@clinicaiq/db';
import { unstable_cache } from 'next/cache';
import { adsConnection, adsCredentials, adsTag, type AdsConnection } from './ads-account';
import { fetchAdInfo, fetchBreakdown, fetchInsights, MetaAdsError, type BreakdownKind, type InsightLevel } from './ads-meta';
import {
  buildAdHours,
  buildAdsReport,
  buildAudience,
  buildPlatforms,
  crmOfAccount,
  isNonBrl,
  NON_BRL_MESSAGE,
  splitAccountResults,
  type AdInfo,
  type AdsReport,
  type BreakdownRow,
  type CrmEventKind,
  type CrmEventRow,
  type InsightRow,
  type MetaErrorKind,
} from './ads-rules';
import { daysOf, reportRange, type DayRange, type ReportPeriodKey } from './report-period';
import { sqlInstant } from './sql';

/**
 * A tela Anúncios: busca os números da Meta (com cache de 15 minutos por
 * clínica) e o que aconteceu no CRM com quem veio de anúncio, e junta os dois
 * com as regras de `ads-rules.ts`. Nada é guardado no banco.
 */

const CACHE_SECONDS = 900;

// ─── CRM: agendou, compareceu e fechou, por anúncio e por dia ────────────────

const KINDS = new Set<CrmEventKind>(['lead', 'scheduled', 'attended', 'won']);

/**
 * O que aconteceu, no período, com os leads que vieram de anúncio. O anúncio
 * de cada lead é o da primeira mensagem com anúncio na conversa dele
 * (`chat_messages.ad.sourceId`). Agregado no banco: volta uma linha por
 * anúncio, tipo e dia.
 */
export async function adLeadEvents(tenantId: string, r: Pick<DayRange, 'from' | 'to'>): Promise<CrmEventRow[]> {
  return leadEvents(
    tenantId,
    r,
    Prisma.sql`
      SELECT DISTINCT ON (c."leadId") c."leadId" AS lead_id, m."ad"->>'sourceId' AS ad_id, NULL::text AS campaign_id, NULL::text AS campaign_name, m."at" AS at
      FROM "chat_messages" m
      JOIN "conversations" c ON c."id" = m."conversationId" AND c."tenantId" = ${tenantId}
      JOIN "leads" l ON l."id" = c."leadId" AND l."tenantId" = ${tenantId} AND l."deletedAt" IS NULL
      WHERE m."tenantId" = ${tenantId} AND m."direction" = 'INBOUND'
        AND m."ad" IS NOT NULL AND jsonb_typeof(m."ad") = 'object'
      ORDER BY c."leadId", m."at" ASC`,
  );
}

/**
 * O mesmo para os leads que vieram do Google (link de WhatsApp do Google): a
 * campanha e o anúncio já estão no lead (`originCampaignId`, `originAdId`).
 * Lead do Google sem campanha (escreveu "vim pelo Google" sem o código) entra
 * no total da clínica, mas fica fora das campanhas.
 */
export async function googleLeadEvents(tenantId: string, r: Pick<DayRange, 'from' | 'to'>): Promise<CrmEventRow[]> {
  return leadEvents(
    tenantId,
    r,
    Prisma.sql`
      SELECT l."id" AS lead_id, l."originAdId" AS ad_id, l."originCampaignId" AS campaign_id, l."originCampaignName" AS campaign_name,
        COALESCE(l."originAt", l."createdAt") AS at
      FROM "leads" l
      WHERE l."tenantId" = ${tenantId} AND l."deletedAt" IS NULL AND l."source" = 'GOOGLE'`,
  );
}

/** Lead, agendou, compareceu e fechou no período, a partir de uma lista (lead, anúncio, campanha, quando chegou). */
async function leadEvents(tenantId: string, r: Pick<DayRange, 'from' | 'to'>, adLeads: Prisma.Sql): Promise<CrmEventRow[]> {
  const etapas = await prisma.pipelineStage.findMany({
    where: { tenantId, role: { in: ['SCHEDULED', 'ATTENDED'] } },
    select: { id: true, role: true },
  });
  const agendou = etapas.filter((e) => e.role === 'SCHEDULED').map((e) => e.id);
  const compareceu = etapas.filter((e) => e.role === 'ATTENDED').map((e) => e.id);
  // Lista vazia no ANY() não casa com nada; um id impossível mantém o SQL igual.
  const lista = (ids: string[]) => (ids.length ? ids : ['-']);

  const rows = await prisma.$queryRaw<{ ad_id: string | null; campaign_id: string | null; campaign_name: string | null; kind: string; day: string; n: number; cents: bigint | number | null }[]>(Prisma.sql`
    WITH ad_leads AS (${adLeads}),
    ev AS (
      SELECT al.ad_id, al.campaign_id, al.campaign_name, 'lead' AS kind, al.at AS at, 0 AS cents
      FROM ad_leads al
      WHERE al.at >= ${sqlInstant(r.from)} AND al.at < ${sqlInstant(r.to)}
      UNION ALL
      SELECT al.ad_id, al.campaign_id, al.campaign_name, 'scheduled', min(a."createdAt"), 0
      FROM "lead_activities" a
      JOIN ad_leads al ON al.lead_id = a."leadId"
      WHERE a."tenantId" = ${tenantId} AND a."type" = 'STAGE_CHANGED'
        AND a."createdAt" >= ${sqlInstant(r.from)} AND a."createdAt" < ${sqlInstant(r.to)}
        AND a."data"->>'to' = ANY(${lista(agendou)})
      GROUP BY al.ad_id, al.campaign_id, al.campaign_name, a."leadId"
      UNION ALL
      SELECT al.ad_id, al.campaign_id, al.campaign_name, 'attended', min(a."createdAt"), 0
      FROM "lead_activities" a
      JOIN ad_leads al ON al.lead_id = a."leadId"
      WHERE a."tenantId" = ${tenantId} AND a."type" = 'STAGE_CHANGED'
        AND a."createdAt" >= ${sqlInstant(r.from)} AND a."createdAt" < ${sqlInstant(r.to)}
        AND a."data"->>'to' = ANY(${lista(compareceu)})
      GROUP BY al.ad_id, al.campaign_id, al.campaign_name, a."leadId"
      UNION ALL
      SELECT al.ad_id, al.campaign_id, al.campaign_name, 'won', l."wonAt", COALESCE(l."estimatedValueCents", 0)
      FROM "leads" l
      JOIN ad_leads al ON al.lead_id = l."id"
      WHERE l."tenantId" = ${tenantId} AND l."deletedAt" IS NULL
        AND l."wonAt" >= ${sqlInstant(r.from)} AND l."wonAt" < ${sqlInstant(r.to)}
    )
    SELECT ad_id, campaign_id, campaign_name, kind,
      to_char((at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
      count(*)::int AS n, sum(cents)::bigint AS cents
    FROM ev
    GROUP BY 1, 2, 3, 4, 5
  `);

  return rows
    .filter((x) => KINDS.has(x.kind as CrmEventKind))
    .map((x) => ({
      adId: x.ad_id && /^\d{5,25}$/.test(x.ad_id) ? x.ad_id : null,
      ...(x.campaign_id && /^\d{1,25}$/.test(x.campaign_id) ? { campaignId: x.campaign_id, campaignName: x.campaign_name } : {}),
      kind: x.kind as CrmEventKind,
      day: x.day,
      n: x.n,
      cents: Number(x.cents ?? 0),
    }));
}

// ─── Meta, com cache ─────────────────────────────────────────────────────────

export interface MetaFetchers {
  insights(tenantId: string, accountId: string, q: { since: string; until: string; level: InsightLevel; daily: boolean }): Promise<{ rows: InsightRow[]; at: number }>;
  adInfo(tenantId: string, accountId: string, adIds: string[]): Promise<[string, AdInfo][]>;
  breakdown(tenantId: string, accountId: string, q: { since: string; until: string; kind: BreakdownKind; campaignId: string | null }): Promise<BreakdownRow[]>;
}

async function tokenFor(tenantId: string, accountId: string): Promise<string> {
  const cred = await adsCredentials(tenantId);
  // A conta saiu entre montar a tela e buscar: não usa o token numa conta que não está mais ligada.
  if (!cred || !cred.accountIds.includes(accountId)) throw new MetaAdsError('auth', 'A conexão com o Gerenciador de Anúncios mudou. Atualize a página.');
  return cred.token;
}

/** Direto na Meta, sem cache (os testes usam este). */
export const liveFetchers: MetaFetchers = {
  async insights(tenantId, accountId, q) {
    return { rows: await fetchInsights(await tokenFor(tenantId, accountId), accountId, q), at: Date.now() };
  },
  async adInfo(tenantId, accountId, adIds) {
    return [...(await fetchAdInfo(await tokenFor(tenantId, accountId), adIds))];
  },
  async breakdown(tenantId, accountId, q) {
    return fetchBreakdown(await tokenFor(tenantId, accountId), accountId, q);
  },
};

/**
 * Com cache de 15 minutos. A chave é a clínica, a conta e o pedido; o token é
 * lido dentro, para nunca entrar na chave. "Atualizar" derruba a etiqueta.
 */
export const cachedFetchers: MetaFetchers = {
  insights: (tenantId, accountId, q) =>
    unstable_cache(() => liveFetchers.insights(tenantId, accountId, q), ['ads-insights', tenantId, accountId, q.since, q.until, q.level, String(q.daily)], {
      revalidate: CACHE_SECONDS,
      tags: [adsTag(tenantId)],
    })(),
  adInfo: (tenantId, accountId, adIds) => {
    const ids = [...new Set(adIds)].sort();
    return unstable_cache(() => liveFetchers.adInfo(tenantId, accountId, ids), ['ads-info', tenantId, accountId, ids.join(',')], {
      revalidate: CACHE_SECONDS,
      tags: [adsTag(tenantId)],
    })();
  },
  breakdown: (tenantId, accountId, q) =>
    unstable_cache(() => liveFetchers.breakdown(tenantId, accountId, q), ['ads-breakdown', tenantId, accountId, q.since, q.until, q.kind, q.campaignId ?? ''], {
      revalidate: CACHE_SECONDS,
      tags: [adsTag(tenantId)],
    })(),
};

// ─── A tela ──────────────────────────────────────────────────────────────────

/** Onde, para quem e a que horas o anúncio rendeu. Vazio se a Meta não devolveu o recorte. */
export interface AdsBreakdowns {
  platforms: ReturnType<typeof buildPlatforms>;
  /** Celular, computador… (o Google informa; a Meta, por enquanto, não). */
  devices?: ReturnType<typeof buildPlatforms>;
  audience: ReturnType<typeof buildAudience>;
  hours: ReturnType<typeof buildAdHours>;
}

export type AdsPageData =
  | { state: 'not_connected' | 'choosing'; connection: AdsConnection }
  | { state: 'error'; connection: AdsConnection; kind: MetaErrorKind; message: string }
  | {
      state: 'ok';
      connection: AdsConnection;
      /** A conta do filtro, ou nulo para todas as contas somadas. */
      accountId: string | null;
      report: AdsReport;
      breakdowns: AdsBreakdowns;
      range: DayRange;
      fetchedAt: string;
      /** As contas que não responderam agora (os números são só das outras). */
      failedAccounts: string[];
    };

/** O nome de cada conta que falhou, para o aviso da tela. */
export const failedNames = (accounts: readonly { id: string; name: string | null }[], ids: readonly string[]) =>
  ids.map((id) => accounts.find((a) => a.id === id)?.name ?? `conta ${id}`);

export async function loadAdsPage(
  tenantId: string,
  period: ReportPeriodKey,
  campaignId: string | null,
  opts: { now?: Date; fetchers?: MetaFetchers; accountId?: string | null } = {},
): Promise<AdsPageData> {
  const connection = await adsConnection(tenantId);
  if (connection.state === 'none') return { state: 'not_connected', connection };
  if (connection.state === 'choosing' || connection.accounts.length === 0) return { state: 'choosing', connection };

  const meta = opts.fetchers ?? cachedFetchers;
  const ligadas = connection.accounts.map((a) => a.id);
  // Filtro de uma conta (só se ela ainda está ligada); sem filtro, todas somadas.
  const filtroConta = opts.accountId && ligadas.includes(opts.accountId) ? opts.accountId : null;
  const contas = filtroConta ? [filtroConta] : ligadas;
  const { current, previous } = reportRange(period, opts.now);
  // O CRM guarda valores em real: conta antiga ligada em outra moeda precisa ser trocada.
  if (connection.accounts.some(isNonBrl)) return { state: 'error', connection, kind: 'permission', message: NON_BRL_MESSAGE };

  try {
    // Os recortes são um extra: se a Meta negar um deles, a tela segue sem aquele gráfico.
    const recorte = (conta: string, kind: BreakdownKind, campanha: string | null) =>
      meta.breakdown(tenantId, conta, { since: current.since, until: current.until, kind, campaignId: campanha }).catch((e) => {
        if (e instanceof MetaAdsError && e.kind === 'auth') throw e;
        return [] as BreakdownRow[];
      });
    const recortes = (conta: string, campanha: string | null) =>
      Promise.all([recorte(conta, 'platform', campanha), recorte(conta, 'audience', campanha), recorte(conta, 'hour', campanha)]).then(([lugar, publico, hora]) => ({
        lugar,
        publico,
        hora,
      }));
    // Os recortes saem junto com os números, já com a campanha pedida. Se ela não existir
    // no período, o relatório ignora o filtro e os recortes são buscados de novo sem ele.
    const recortesCedo = new Map(
      contas.map((conta) => {
        const p = recortes(conta, campaignId);
        p.catch(() => undefined); // o erro é tratado lá embaixo; aqui só não fica solto
        return [conta, p] as const;
      }),
    );
    const daConta = (conta: string) =>
      Promise.all([
        meta.insights(tenantId, conta, { since: previous.since, until: current.until, level: 'campaign', daily: true }),
        meta.insights(tenantId, conta, { since: current.since, until: current.until, level: 'campaign', daily: false }),
        meta.insights(tenantId, conta, { since: current.since, until: current.until, level: 'account', daily: false }),
        meta.insights(tenantId, conta, { since: current.since, until: current.until, level: 'ad', daily: false }),
      ]).then(([campanhaDia, campanha, total, anuncio]) => ({ conta, campanhaDia, campanha, total, anuncio }));
    const [tentativas, crmTodos, crmTodosAntes] = await Promise.all([
      Promise.allSettled(contas.map(daConta)),
      adLeadEvents(tenantId, current),
      adLeadEvents(tenantId, previous),
    ]);
    // Uma conta com problema não derruba as outras; todas com problema, vale o erro.
    const { ok: porConta, failed, error } = splitAccountResults(contas, tentativas, (e) => e instanceof MetaAdsError && e.kind === 'auth');
    if (error) throw error;
    if (failed.length) console.error('[crm] contas de anúncios sem resposta', { tenantId, falharam: failed.length, de: contas.length });

    // De qual conta é cada campanha e cada anúncio (para o filtro por conta).
    const donoCampanha = new Map<string, string>();
    const donoAnuncio = new Map<string, string>();
    for (const c of porConta) {
      for (const r of [...c.campanhaDia.rows, ...c.anuncio.rows]) if (r.campaignId) donoCampanha.set(r.campaignId, c.conta);
      for (const r of c.anuncio.rows) if (r.adId) donoAnuncio.set(r.adId, c.conta);
    }
    const porAnuncio = porConta.flatMap((c) => c.anuncio.rows);

    const anuncios = new Set<string>();
    for (const r of porAnuncio) if (r.adId) anuncios.add(r.adId);
    for (const r of [...crmTodos, ...crmTodosAntes]) if (r.adId) anuncios.add(r.adId);
    // Sem a ficha, a tela ainda funciona: só ficam sem miniatura (e sem campanha os anúncios antigos).
    // O token é o mesmo para todas as contas: a ficha vem de uma busca só.
    const fichas = anuncios.size
      ? await meta.adInfo(tenantId, contas[0], [...anuncios].slice(0, 400)).catch((e) => {
          if (e instanceof MetaAdsError && e.kind === 'auth') throw e;
          return [] as [string, AdInfo][];
        })
      : [];

    // Com uma conta no filtro, o CRM conta só quem veio dos anúncios dela.
    const daContaEscolhida = (rows: CrmEventRow[]) => {
      if (!filtroConta) return rows;
      const ads = new Map(donoAnuncio);
      const adCampaign = new Map<string, string | null>();
      for (const [id, info] of fichas) {
        if (info.accountId && !ads.has(id)) ads.set(id, info.accountId);
        adCampaign.set(id, info.campaignId);
      }
      return crmOfAccount(rows, filtroConta, { campaigns: donoCampanha, ads, adCampaign });
    };
    const crmAtual = daContaEscolhida(crmTodos);
    const crmAntes = daContaEscolhida(crmTodosAntes);

    const report = buildAdsReport({
      days: daysOf(current),
      previous: { since: previous.since, until: previous.until },
      campaignDaily: porConta.flatMap((c) => c.campanhaDia.rows),
      adTotals: porAnuncio,
      // O alcance de cada conta somado (quem viu anúncio de duas contas conta duas vezes).
      accountReach: porConta.reduce((s, c) => s + (c.total.rows[0]?.reach ?? 0), 0),
      campaignReach: new Map(porConta.flatMap((c) => c.campanha.rows.filter((r) => r.campaignId).map((r) => [r.campaignId!, r.reach] as const))),
      adInfo: new Map(fichas),
      crmCurrent: crmAtual,
      crmPrevious: crmAntes,
      campaignId,
    });
    const at = Math.min(...porConta.flatMap((c) => [c.campanhaDia.at, c.campanha.at, c.total.at, c.anuncio.at]));
    // A campanha do filtro já foi conferida no relatório: os recortes seguem o mesmo filtro.
    const porRecorte = await Promise.all(porConta.map((c) => (report.campaignId === campaignId ? recortesCedo.get(c.conta)! : recortes(c.conta, report.campaignId))));
    const breakdowns: AdsBreakdowns = {
      platforms: buildPlatforms(porRecorte.flatMap((c) => c.lugar)),
      audience: buildAudience(porRecorte.flatMap((c) => c.publico)),
      hours: buildAdHours(porRecorte.flatMap((c) => c.hora)),
    };
    return {
      state: 'ok',
      connection,
      accountId: filtroConta,
      report,
      breakdowns,
      range: current,
      fetchedAt: new Date(at).toISOString(),
      failedAccounts: failedNames(connection.accounts, failed),
    };
  } catch (e) {
    if (e instanceof MetaAdsError) return { state: 'error', connection, kind: e.kind, message: e.message };
    console.error('[crm] tela de anúncios falhou', { tenantId, message: e instanceof Error ? e.name : 'erro desconhecido' });
    return { state: 'error', connection, kind: 'other', message: 'Não foi possível montar os números agora. Tente de novo.' };
  }
}
