import 'server-only';

import { getTenantClient } from '@clinicaiq/db';
import { tenantOf } from './http';

/**
 * Avisos do Flow sobre pedidos esperando decisão. O mesmo aviso pode chegar
 * duas vezes, e o "resolvido" pode chegar antes de um pedido atrasado.
 */
export async function receive(event: Record<string, unknown>): Promise<void> {
  const data = (event.data ?? {}) as Record<string, unknown>;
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
