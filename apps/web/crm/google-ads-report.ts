import 'server-only';

import { unstable_cache } from 'next/cache';
import { googleAdsConnection, googleAdsCredentials, googleAdsTag, type GoogleAdsConnection } from './google-ads-account';
import { GoogleAdsError, googleSearch } from './google-ads-api';
import { buildGoogleAudience, parseGoogleBreakdown, parseGoogleRow, type GoogleBreakdownKind } from './google-ads-rules';
import {
  buildAdHours,
  buildAdsReport,
  buildPlatforms,
  crmOfAccount,
  isNonBrl,
  NON_BRL_MESSAGE,
  splitAccountResults,
  type AdInfo,
  type AdsReport,
  type BreakdownRow,
  type CrmEventRow,
  type InsightRow,
  type MetaErrorKind,
} from './ads-rules';
import { failedNames, googleLeadEvents, type AdsBreakdowns } from './ads-report';
import { daysOf, reportRange, type DayRange, type ReportPeriodKey } from './report-period';

/**
 * A aba Google da tela Anúncios: busca os números do Google Ads (com cache de
 * 15 minutos por clínica) e monta o mesmo relatório da aba Meta, com as regras
 * de `ads-rules.ts`. Nada é guardado no banco.
 */

const CACHE_SECONDS = 900;

export type GoogleLevel = 'account' | 'campaign' | 'ad';

const METRICAS = 'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions';
const dia = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '1970-01-01');
const entre = (since: string, until: string) => `segments.date BETWEEN '${dia(since)}' AND '${dia(until)}'`;
const daCampanha = (id: string | null) => (id && /^\d{1,25}$/.test(id) ? ` AND campaign.id = ${id}` : '');

/** A consulta de cada nível (só leitura, GAQL). */
export function insightsQuery(q: { since: string; until: string; level: GoogleLevel; daily: boolean }): string {
  const data = q.daily ? ', segments.date' : '';
  if (q.level === 'account') return `SELECT ${METRICAS}${data} FROM customer WHERE ${entre(q.since, q.until)}`;
  if (q.level === 'campaign') return `SELECT campaign.id, campaign.name, ${METRICAS}${data} FROM campaign WHERE ${entre(q.since, q.until)}`;
  return `SELECT campaign.id, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name, ${METRICAS}${data} FROM ad_group_ad WHERE ${entre(q.since, q.until)}`;
}

/** A consulta de cada recorte. Idade e gênero vêm das visões próprias do Google. */
export function breakdownQuery(q: { since: string; until: string; kind: GoogleBreakdownKind; campaignId: string | null }): string {
  const filtro = `${entre(q.since, q.until)}${daCampanha(q.campaignId)}`;
  switch (q.kind) {
    case 'network':
      return `SELECT segments.ad_network_type, ${METRICAS} FROM campaign WHERE ${filtro}`;
    case 'device':
      return `SELECT segments.device, ${METRICAS} FROM campaign WHERE ${filtro}`;
    case 'hour':
      return `SELECT segments.hour, ${METRICAS} FROM campaign WHERE ${filtro}`;
    case 'age':
      return `SELECT ad_group_criterion.age_range.type, ${METRICAS} FROM age_range_view WHERE ${filtro}`;
    case 'gender':
      return `SELECT ad_group_criterion.gender.type, ${METRICAS} FROM gender_view WHERE ${filtro}`;
  }
}

export interface GoogleFetchers {
  insights(tenantId: string, customerId: string, q: { since: string; until: string; level: GoogleLevel; daily: boolean }): Promise<{ rows: InsightRow[]; at: number }>;
  breakdown(tenantId: string, customerId: string, q: { since: string; until: string; kind: GoogleBreakdownKind; campaignId: string | null }): Promise<BreakdownRow[]>;
}

async function credFor(tenantId: string, customerId: string) {
  const cred = await googleAdsCredentials(tenantId);
  // A conta saiu entre montar a tela e buscar: não usa o token numa conta que não está mais ligada.
  const conta = cred?.accounts.find((a) => a.customerId === customerId);
  if (!cred || !conta) throw new GoogleAdsError('auth', 'A conexão com o Google Ads mudou. Atualize a página.');
  return { accessToken: cred.accessToken, customerId: conta.customerId, loginCustomerId: conta.loginCustomerId };
}

/** Direto no Google, sem cache (os testes usam este). */
export const liveGoogleFetchers: GoogleFetchers = {
  async insights(tenantId, customerId, q) {
    const c = await credFor(tenantId, customerId);
    const rows = await googleSearch(c.accessToken, c.customerId, c.loginCustomerId, insightsQuery(q));
    return { rows: rows.map(parseGoogleRow), at: Date.now() };
  },
  async breakdown(tenantId, customerId, q) {
    const c = await credFor(tenantId, customerId);
    const rows = await googleSearch(c.accessToken, c.customerId, c.loginCustomerId, breakdownQuery(q));
    return rows.map((r) => parseGoogleBreakdown(r, q.kind));
  },
};

/** Com cache de 15 minutos. A chave é a clínica, a conta e o pedido; o token nunca entra nela. */
export const cachedGoogleFetchers: GoogleFetchers = {
  insights: (tenantId, customerId, q) =>
    unstable_cache(() => liveGoogleFetchers.insights(tenantId, customerId, q), ['gads-insights', tenantId, customerId, q.since, q.until, q.level, String(q.daily)], {
      revalidate: CACHE_SECONDS,
      tags: [googleAdsTag(tenantId)],
    })(),
  breakdown: (tenantId, customerId, q) =>
    unstable_cache(() => liveGoogleFetchers.breakdown(tenantId, customerId, q), ['gads-breakdown', tenantId, customerId, q.since, q.until, q.kind, q.campaignId ?? ''], {
      revalidate: CACHE_SECONDS,
      tags: [googleAdsTag(tenantId)],
    })(),
};

export type GoogleAdsPageData =
  | { state: 'not_connected' | 'choosing'; connection: GoogleAdsConnection }
  | { state: 'error'; connection: GoogleAdsConnection; kind: MetaErrorKind; message: string }
  | {
      state: 'ok';
      connection: GoogleAdsConnection;
      /** A conta do filtro, ou nulo para todas as contas somadas. */
      accountId: string | null;
      report: AdsReport;
      breakdowns: AdsBreakdowns;
      range: DayRange;
      fetchedAt: string;
      /** As contas que não responderam agora (os números são só das outras). */
      failedAccounts: string[];
    };

export async function loadGoogleAdsPage(
  tenantId: string,
  period: ReportPeriodKey,
  campaignId: string | null,
  opts: { now?: Date; fetchers?: GoogleFetchers; accountId?: string | null } = {},
): Promise<GoogleAdsPageData> {
  const connection = await googleAdsConnection(tenantId);
  if (connection.state === 'none') return { state: 'not_connected', connection };
  if (connection.state === 'choosing' || connection.accounts.length === 0) return { state: 'choosing', connection };

  const g = opts.fetchers ?? cachedGoogleFetchers;
  const ligadas = connection.accounts.map((a) => a.id);
  // Filtro de uma conta (só se ela ainda está ligada); sem filtro, todas somadas.
  const filtroConta = opts.accountId && ligadas.includes(opts.accountId) ? opts.accountId : null;
  const contas = filtroConta ? [filtroConta] : ligadas;
  const { current, previous } = reportRange(period, opts.now);
  // O CRM guarda valores em real: conta antiga ligada em outra moeda precisa ser trocada.
  if (connection.accounts.some(isNonBrl)) return { state: 'error', connection, kind: 'permission', message: NON_BRL_MESSAGE };

  try {
    // Os recortes são um extra: se o Google negar um deles, a tela segue sem aquele gráfico.
    const recorte = (conta: string, kind: GoogleBreakdownKind, campanha: string | null) =>
      g.breakdown(tenantId, conta, { since: current.since, until: current.until, kind, campaignId: campanha }).catch((e) => {
        if (e instanceof GoogleAdsError && e.kind === 'auth') throw e;
        return [] as BreakdownRow[];
      });
    const recortes = (conta: string, campanha: string | null) =>
      Promise.all([
        recorte(conta, 'network', campanha),
        recorte(conta, 'device', campanha),
        recorte(conta, 'age', campanha),
        recorte(conta, 'gender', campanha),
        recorte(conta, 'hour', campanha),
      ]).then(([rede, aparelho, idade, genero, hora]) => ({ rede, aparelho, idade, genero, hora }));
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
        g.insights(tenantId, conta, { since: previous.since, until: current.until, level: 'campaign', daily: true }),
        g.insights(tenantId, conta, { since: current.since, until: current.until, level: 'ad', daily: false }),
      ]).then(([campanhaDia, anuncio]) => ({ conta, campanhaDia, anuncio }));
    const [tentativas, crmTodos, crmTodosAntes] = await Promise.all([
      Promise.allSettled(contas.map(daConta)),
      // Os leads que chegaram pelo link de WhatsApp do Google, com a campanha de cada um.
      googleLeadEvents(tenantId, current),
      googleLeadEvents(tenantId, previous),
    ]);
    // Uma conta com problema não derruba as outras; todas com problema, vale o erro.
    const { ok: porConta, failed, error } = splitAccountResults(contas, tentativas, (e) => e instanceof GoogleAdsError && e.kind === 'auth');
    if (error) throw error;
    if (failed.length) console.error('[crm] contas do google ads sem resposta', { tenantId, falharam: failed.length, de: contas.length });

    // Com uma conta no filtro, o CRM conta só os leads das campanhas dela.
    const donoCampanha = new Map<string, string>();
    for (const c of porConta) for (const r of [...c.campanhaDia.rows, ...c.anuncio.rows]) if (r.campaignId) donoCampanha.set(r.campaignId, c.conta);
    const daContaEscolhida = (rows: CrmEventRow[]) => (filtroConta ? crmOfAccount(rows, filtroConta, { campaigns: donoCampanha, ads: new Map() }) : rows);
    const crmAtual = daContaEscolhida(crmTodos);
    const crmAntes = daContaEscolhida(crmTodosAntes);
    const porAnuncio = porConta.flatMap((c) => c.anuncio.rows);

    // A "ficha" de cada anúncio sai da própria linha: o Google não tem miniatura para anúncio de pesquisa.
    const fichas = new Map<string, AdInfo>();
    for (const r of porAnuncio) {
      if (r.adId) fichas.set(r.adId, { name: r.adName, campaignId: r.campaignId, campaignName: r.campaignName, thumbnailUrl: null });
    }
    // O anúncio que trouxe lead mas não rodou neste período: a campanha vem do lead.
    for (const r of [...crmAtual, ...crmAntes]) {
      if (r.adId && r.campaignId && !fichas.has(r.adId)) fichas.set(r.adId, { name: null, campaignId: r.campaignId, campaignName: r.campaignName ?? null, thumbnailUrl: null });
    }

    const report = buildAdsReport({
      days: daysOf(current),
      previous: { since: previous.since, until: previous.until },
      campaignDaily: porConta.flatMap((c) => c.campanhaDia.rows),
      adTotals: porAnuncio,
      accountReach: 0,
      campaignReach: new Map(),
      adInfo: fichas,
      crmCurrent: crmAtual,
      crmPrevious: crmAntes,
      campaignId,
    });
    // A campanha do filtro já foi conferida no relatório: os recortes seguem o mesmo filtro.
    const porRecorte = await Promise.all(porConta.map((c) => (report.campaignId === campaignId ? recortesCedo.get(c.conta)! : recortes(c.conta, report.campaignId))));
    const breakdowns: AdsBreakdowns = {
      platforms: buildPlatforms(porRecorte.flatMap((c) => c.rede)),
      devices: buildPlatforms(porRecorte.flatMap((c) => c.aparelho)),
      audience: buildGoogleAudience(
        porRecorte.flatMap((c) => c.idade),
        porRecorte.flatMap((c) => c.genero),
      ),
      hours: buildAdHours(porRecorte.flatMap((c) => c.hora)),
    };
    const at = Math.min(...porConta.flatMap((c) => [c.campanhaDia.at, c.anuncio.at]));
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
    if (e instanceof GoogleAdsError) return { state: 'error', connection, kind: e.kind, message: e.message };
    console.error('[crm] aba google falhou', { tenantId, message: e instanceof Error ? e.name : 'erro desconhecido' });
    return { state: 'error', connection, kind: 'other', message: 'Não foi possível montar os números agora. Tente de novo.' };
  }
}
