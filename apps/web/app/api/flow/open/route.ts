import { getTenantClient } from '@clinicaiq/db';
import { activeLink, canSeeRequests, panelLink } from '@/flow/panel';
import { flowConfig } from '@/flow/config';
import { currentAccess } from '@/lib/guard';

export const dynamic = 'force-dynamic';

const text = (message: string, status: number) =>
  new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/**
 * Uma página que segue adiante, e não um 303: a CSP tem `form-action 'self'`,
 * e o navegador bloqueia o redirecionamento depois do formulário.
 */
function seguir(url: string) {
  const destino = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${destino}"><p><a href="${destino}">Abrir o riaflo</a></p>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } },
  );
}

/** Protegida pelo Clerk: não está na lista pública do middleware. */
export async function POST(request: Request) {
  const config = flowConfig();
  if (!config) return new Response(null, { status: 404 });
  // Só o próprio site abre o painel: um formulário de fora não gera link.
  const origin = request.headers.get('origin');
  if (!origin || new URL(origin).host !== request.headers.get('host')) return text('Pedido recusado.', 403);

  const access = await currentAccess();
  if (!access || !canSeeRequests(access.role)) return text('Sem acesso.', 403);
  const [link, user] = await Promise.all([
    activeLink(access.tenantId),
    getTenantClient(access.tenantId).user.findFirst({ where: { id: access.userId }, select: { name: true } }),
  ]);
  if (!link) return text('Esta clínica não está ligada ao riaflo.', 404);
  const url = await panelLink(link.accountId, { ref: access.userId, name: user?.name || 'Equipe' });
  // O link que já entra logado só existe no riaflo em desenvolvimento.
  return seguir(url ?? `${config.url}/painel/`);
}
