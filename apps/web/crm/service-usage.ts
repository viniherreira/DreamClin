import 'server-only';

import { unstable_cache } from 'next/cache';
import { CloudApiError } from '@clinicaiq/whatsapp';
import { activeCloudAccount, cloudClient } from './cloud';
import { serviceMonth, summarizeService, type ServiceUsage } from './service-quota';

/**
 * O uso das mensagens de atendimento grátis do mês, lido da Meta com o token
 * da clínica. Nada é guardado: fica em memória por 15 minutos, como os números
 * dos anúncios. A Meta atualiza essa conta com algum atraso.
 */

const CACHE_SECONDS = 15 * 60;

/** O uso do mês, ou null quando não há número conectado ou a Meta não respondeu (a tela só deixa de mostrar). */
export async function serviceUsage(tenantId: string, now: Date = new Date()): Promise<ServiceUsage | null> {
  const conta = await activeCloudAccount(tenantId);
  if (!conta) return null;
  const mes = serviceMonth(now);
  const buscar = async (): Promise<ServiceUsage> => {
    const r = await cloudClient(conta).pricingAnalytics(mes.start.getTime() / 1000, Date.now() / 1000);
    return summarizeService(r.points, conta.displayPhone, r.currency);
  };
  try {
    // Falha não fica guardada: o cache só grava o que deu certo. O token não entra na chave.
    return await unstable_cache(buscar, ['whatsapp-uso', tenantId, conta.phoneNumberId, mes.key], { revalidate: CACHE_SECONDS })();
  } catch (e) {
    console.error('[crm] uso das mensagens grátis não veio da Meta', {
      tenantId,
      status: e instanceof CloudApiError ? e.status : undefined,
      codigo: e instanceof CloudApiError ? e.code : undefined,
      erro: e instanceof Error ? e.name : 'desconhecido',
    });
    return null;
  }
}
