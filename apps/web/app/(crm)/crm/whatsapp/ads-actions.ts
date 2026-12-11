'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { headers } from 'next/headers';
import { guardCrmAction } from '@/crm/guard';
import * as ads from '@/crm/ads-account';
import type { AdAccountOption } from '@/crm/ads-meta';
import { rateLimit } from '@/lib/rate-limit';

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

/** Só gestor conecta, troca ou desconecta; depois de mudar, os números são buscados de novo. */
async function comoGestor<T extends object>(fn: (g: { tenantId: string; userId: string }) => Promise<Result<T>>): Promise<Result<T>> {
  const g = await guardCrmAction('crm_config');
  if (!g.ok) return g;
  const r = await fn(g);
  if (r.ok) {
    revalidateTag(ads.adsTag(g.tenantId));
    revalidatePath('/crm/whatsapp');
    revalidatePath('/crm/anuncios');
  }
  return r;
}

/** A página só vale se for deste site (https e o mesmo endereço do pedido). */
async function paginaDoSite(pageUrl: unknown): Promise<string | null> {
  if (typeof pageUrl !== 'string' || pageUrl.length > 500) return null;
  try {
    const u = new URL(pageUrl);
    const host = (await headers()).get('host');
    return u.protocol === 'https:' && host && u.host === host ? `${u.origin}${u.pathname}` : null;
  } catch {
    return null;
  }
}

export const finishAdsLoginAction = async (
  auth: { code?: string; accessToken?: string },
  pageUrl?: string,
): Promise<Result<{ accounts: AdAccountOption[]; chosen: AdAccountOption[] }>> => {
  const pagina = await paginaDoSite(pageUrl);
  const limpo = { code: typeof auth?.code === 'string' ? auth.code : null, accessToken: typeof auth?.accessToken === 'string' ? auth.accessToken : null };
  return comoGestor((g) => ads.startAdsConnection(g.tenantId, g.userId, limpo, pagina));
};

/** As contas marcadas (uma ou várias). */
export const chooseAdAccountsAction = async (accountIds: string[]): Promise<Result> =>
  comoGestor((g) => ads.chooseAdAccounts(g.tenantId, g.userId, Array.isArray(accountIds) ? accountIds.slice(0, 50).map((x) => String(x ?? '')) : []));

export const disconnectAdsAction = async (): Promise<Result> => comoGestor((g) => ads.disconnectAds(g.tenantId, g.userId));

/** As contas que dá para escolher (para "Escolher contas"). Só leitura. */
export async function listAdAccountsAction(): Promise<Result<{ accounts: AdAccountOption[] }>> {
  const g = await guardCrmAction('crm_config', { write: false });
  if (!g.ok) return g;
  return ads.adAccountOptions(g.tenantId);
}

/** O botão "Atualizar" da tela Anúncios: busca os números da Meta de novo. */
export async function refreshAdsAction(): Promise<Result> {
  const g = await guardCrmAction('crm', { write: false });
  if (!g.ok) return g;
  if (g.ownOnly) return { ok: false, message: 'Os números dos anúncios são da clínica inteira. Peça a um gestor.' };
  // Uma vez por minuto por clínica (contado no banco): cada clique busca tudo de novo no gerenciador.
  const vez = await rateLimit(`ads-refresh:${g.tenantId}`, 1, 60_000);
  if (!vez.ok) return { ok: false, message: `Os números acabaram de ser atualizados. Espere ${vez.retryAfter} segundos e tente de novo.` };
  revalidateTag(ads.adsTag(g.tenantId));
  revalidatePath('/crm/anuncios');
  return { ok: true };
}
