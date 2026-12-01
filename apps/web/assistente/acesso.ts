import 'server-only';

/** Quando o assistente existe para uma clínica, e quanto ela pode perguntar. */
import { decrypt, prisma } from '@clinicaiq/db';
import { flowConfig } from '@/flow/config';
import { getTenantAccess, getTenantModules } from '@/lib/access';
import { rateLimit } from '@/lib/rate-limit';

export const LIMITE_DIA_CLINICA = 100;
export const LIMITE_HORA_USUARIO = 30;

export function cerebroConfig(env: Record<string, string | undefined> = process.env) {
  const url = env.BRAIN_URL?.replace(/\/$/, '');
  const key = env.BRAIN_KEY;
  return url && key ? { url, key } : null;
}

/**
 * Nulo = o assistente não existe para esta clínica: sem o Flow ou o cérebro
 * configurados, sem liberação, assinatura com pendência ou ligação sem agente.
 */
export async function assistenteDa(tenantId: string): Promise<{ agentKey: string } | null> {
  const mestra = process.env.ENCRYPTION_MASTER_KEY;
  if (!flowConfig() || !cerebroConfig() || !mestra) return null;
  const [assinatura, acesso, modulos, ligacao] = await Promise.all([
    prisma.subscription.findUnique({
      where: { tenantId },
      select: { assistantEnabled: true, plan: { select: { assistantEnabled: true } } },
    }),
    getTenantAccess(tenantId),
    getTenantModules(tenantId),
    prisma.flowConnection.findFirst({ where: { tenantId, disabledAt: null }, select: { assistantKeyEncrypted: true } }),
  ]);
  const liberado = assinatura?.assistantEnabled || assinatura?.plan.assistantEnabled;
  if (!liberado || acesso.level !== 'full' || !modulos.clinic || !ligacao?.assistantKeyEncrypted) return null;
  return { agentKey: decrypt(ligacao.assistantKeyEncrypted, mestra, tenantId) };
}

export async function checarLimites(
  tenantId: string,
  userId: string,
): Promise<{ ok: true } | { ok: false; retryAfter: number; mensagem: string }> {
  const usuario = await rateLimit(`assistente:usuario:${tenantId}:${userId}`, LIMITE_HORA_USUARIO, 60 * 60_000);
  if (!usuario.ok) return { ok: false, retryAfter: usuario.retryAfter, mensagem: 'Muitas perguntas seguidas. Tente de novo daqui a pouco.' };
  const clinica = await rateLimit(`assistente:clinica:${tenantId}`, LIMITE_DIA_CLINICA, 24 * 60 * 60_000);
  if (!clinica.ok) return { ok: false, retryAfter: clinica.retryAfter, mensagem: 'Limite de perguntas de hoje atingido.' };
  return { ok: true };
}
