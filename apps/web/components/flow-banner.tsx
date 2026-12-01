import { pendingFor } from '@/flow/panel';
import { currentAccess } from '@/lib/guard';
import { FlowBannerAviso } from './flow-banner-aviso';

/** Pedidos do agente esperando decisão. Falha em silêncio: nunca derruba a tela. */
export async function FlowBanner() {
  let count = 0;
  try {
    const access = await currentAccess();
    if (access) count = await pendingFor(access.tenantId, access.role);
  } catch (error) {
    console.error('[flow] não deu para contar os pedidos', error instanceof Error ? error.message : error);
  }
  return count === 0 ? null : <FlowBannerAviso count={count} />;
}
