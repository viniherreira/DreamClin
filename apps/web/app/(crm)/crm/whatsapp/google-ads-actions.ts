'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { guardCrmAction } from '@/crm/guard';
import * as google from '@/crm/google-ads-account';
import type { GoogleAdsAccountOption } from '@/crm/google-ads-api';
import { rateLimit } from '@/lib/rate-limit';

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

/** Só gestor escolhe as contas ou desconecta; depois de mudar, os números são buscados de novo. */
async function comoGestor(fn: (g: { tenantId: string; userId: string }) => Promise<Result>): Promise<Result> {
  const g = await guardCrmAction('crm_config');
  if (!g.ok) return g;
  const r = await fn(g);
  if (r.ok) {
    revalidateTag(google.googleAdsTag(g.tenantId));
    revalidatePath('/crm/whatsapp');
    revalidatePath('/crm/anuncios/google');
  }
  return r;
}

/** As contas marcadas (uma ou várias). */
export const chooseGoogleAdsAccountsAction = async (accountIds: string[]): Promise<Result> =>
  comoGestor((g) => google.chooseGoogleAdsAccounts(g.tenantId, g.userId, Array.isArray(accountIds) ? accountIds.slice(0, 50).map((x) => String(x ?? '')) : []));

export const disconnectGoogleAdsAction = async (): Promise<Result> => comoGestor((g) => google.disconnectGoogleAds(g.tenantId, g.userId));

/** As contas que dá para escolher (para escolher as contas). Só leitura. */
export async function listGoogleAdsAccountsAction(): Promise<Result<{ accounts: GoogleAdsAccountOption[] }>> {
  const g = await guardCrmAction('crm_config', { write: false });
  if (!g.ok) return g;
  return google.googleAdsAccountOptions(g.tenantId);
}

/** O botão "Atualizar" da aba Google: busca os números de novo. */
export async function refreshGoogleAdsAction(): Promise<Result> {
  const g = await guardCrmAction('crm', { write: false });
  if (!g.ok) return g;
  if (g.ownOnly) return { ok: false, message: 'Os números dos anúncios são da clínica inteira. Peça a um gestor.' };
  // Uma vez por minuto por clínica (contado no banco): cada clique busca tudo de novo no gerenciador.
  const vez = await rateLimit(`gads-refresh:${g.tenantId}`, 1, 60_000);
  if (!vez.ok) return { ok: false, message: `Os números acabaram de ser atualizados. Espere ${vez.retryAfter} segundos e tente de novo.` };
  revalidateTag(google.googleAdsTag(g.tenantId));
  revalidatePath('/crm/anuncios/google');
  return { ok: true };
}
