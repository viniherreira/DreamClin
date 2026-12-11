'use server';

import { flowConfig } from '@/flow/config';
import { criarCodigo, lerPedido, pilotoLiberado, voltaPara } from '@/flow/oauth';
import { currentAccess } from '@/lib/guard';

export type Decisao = { ok: true; url: string } | { ok: false; erro: string };

/**
 * Devolve o endereço em vez de redirecionar: a CSP tem `form-action 'self'`.
 * Confere tudo de novo, porque o pedido volta do navegador.
 */
export async function decidirConexao(params: Record<string, string>, autorizar: boolean): Promise<Decisao> {
  const config = flowConfig();
  const pedido = config && params && lerPedido(params, config);
  if (!pedido) return { ok: false, erro: 'Pedido de conexão inválido. Comece de novo pelo riaflo.' };
  if (autorizar !== true) return { ok: true, url: voltaPara(pedido, { error: 'access_denied' }) };
  const access = await currentAccess();
  if (access?.role !== 'OWNER') return { ok: false, erro: 'Só o proprietário da clínica pode conectar ao riaflo.' };
  if (!(await pilotoLiberado(access.tenantId))) {
    return { ok: false, erro: 'Os agentes de IA ainda não estão liberados para esta clínica.' };
  }
  return { ok: true, url: voltaPara(pedido, { code: await criarCodigo(pedido, access) }) };
}
