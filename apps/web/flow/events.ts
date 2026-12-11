import 'server-only';

import { criarAssistente, desligarLigacao, getTenantClient, guardarLigacao, prisma } from '@clinicaiq/db';
import { flowConfig } from './config';
import { tenantOf } from './http';

/**
 * A clínica foi ligada ou desligada pelo painel do riaflo. Falha ao criar o
 * assistente vira erro: o riaflo entrega o aviso de novo.
 */
async function conexao(type: string, data: Record<string, unknown>): Promise<void> {
  const { account_id: accountId, external_ref: externalRef } = data;
  if (typeof accountId !== 'string' || !/^acc_[A-Za-z0-9_]{1,80}$/.test(accountId)) return;
  if (typeof externalRef !== 'string') return;
  const tenant = await prisma.tenant.findUnique({ where: { id: externalRef }, select: { id: true } });
  const config = flowConfig();
  if (!tenant || !config) return;
  if (type === 'connection.disabled') return desligarLigacao(tenant.id, accountId);
  await guardarLigacao(tenant.id, accountId);
  await criarAssistente(config, { tenantId: tenant.id, accountId, masterKey: process.env.ENCRYPTION_MASTER_KEY });
}

/**
 * Avisos do Flow sobre pedidos esperando decisão. O mesmo aviso pode chegar
 * duas vezes, e o "resolvido" pode chegar antes de um pedido atrasado.
 */
export async function receive(event: Record<string, unknown>): Promise<void> {
  const data = (event.data ?? {}) as Record<string, unknown>;
  if (event.type === 'connection.created' || event.type === 'connection.disabled') return conexao(event.type, data);
  const approvalId = data.approval_id;
  const tenantId = await tenantOf(data.external_ref);
  if (!tenantId || typeof approvalId !== 'string') return;

  const db = getTenantClient(tenantId);
  if (event.type === 'approval.requested') {
    const expiresAt = new Date(String(data.expires_at));
    if (Number.isNaN(expiresAt.getTime())) return;
    // Se já existe (repetido ou já resolvido), fica como está.
    await db.flowApproval.createMany({ data: [{ tenantId, approvalId, expiresAt }], skipDuplicates: true });
  } else if (event.type === 'approval.resolved') {
    const resolvedAt = new Date();
    await db.flowApproval.createMany({
      data: [{ tenantId, approvalId, expiresAt: resolvedAt, resolvedAt }],
      skipDuplicates: true,
    });
    await db.flowApproval.updateMany({
      where: { approvalId, resolvedAt: null },
      data: { resolvedAt },
    });
  }
}
