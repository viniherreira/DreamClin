import 'server-only';

/** Quem pode usar a central de agentes. Menu, página e actions perguntam aqui. */
import { getTenantClient } from '@clinicaiq/db';
import { getTenantModules } from '@/lib/access';
import { currentAccess } from '@/lib/guard';
import type { Role } from '@/lib/permissions';
import type { Pessoa } from './central';
import { flowConfig } from './config';
import { activeLink, canSeeRequests } from './panel';

/** A conta da clínica no Flow, se esta pessoa pode vê-la. */
export async function contaDaCentral(tenantId: string, role: Role): Promise<string | null> {
  if (!flowConfig() || !canSeeRequests(role)) return null;
  const [link, modules] = await Promise.all([activeLink(tenantId), getTenantModules(tenantId)]);
  return modules.clinic ? (link?.accountId ?? null) : null;
}

export async function centralAccess(): Promise<{ tenantId: string; accountId: string; person: Pessoa } | null> {
  const access = await currentAccess();
  if (!access) return null;
  const accountId = await contaDaCentral(access.tenantId, access.role);
  if (!accountId) return null;
  const user = await getTenantClient(access.tenantId).user.findFirst({
    where: { id: access.userId },
    select: { name: true },
  });
  return { tenantId: access.tenantId, accountId, person: { ref: access.userId, name: user?.name || 'Equipe' } };
}
