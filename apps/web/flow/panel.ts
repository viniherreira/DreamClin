import 'server-only';

/** A faixa de pedidos e o link do painel do Flow. Só proprietário e administrador. */
import { getTenantClient, prisma } from '@clinicaiq/db';
import type { Role } from '@/lib/permissions';
import { flowConfig } from './config';

export const canSeeRequests = (role: Role) => role === 'OWNER' || role === 'ADMIN';

export const activeLink = (tenantId: string) =>
  prisma.flowConnection.findFirst({ where: { tenantId, disabledAt: null }, select: { accountId: true } });

export async function pendingFor(tenantId: string, role: Role): Promise<number> {
  if (!flowConfig() || !canSeeRequests(role)) return 0;
  if (!(await activeLink(tenantId))) return 0;
  return getTenantClient(tenantId).flowApproval.count({ where: { resolvedAt: null, expiresAt: { gt: new Date() } } });
}

export async function panelLink(accountId: string, person: { ref: string; name: string }): Promise<string | null> {
  const config = flowConfig();
  if (!config) return null;
  try {
    const res = await fetch(`${config.url}/v1/connector/accounts/${accountId}/panel-links`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.connectorKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ person: { ref: person.ref.slice(0, 100), name: person.name.slice(0, 100) } }),
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as { url: string }).url : null;
  } catch {
    return null;
  }
}
