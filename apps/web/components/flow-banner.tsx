import { headers } from 'next/headers';
import Link from 'next/link';
import { pendingFor } from '@/flow/panel';
import { currentAccess } from '@/lib/guard';

/** Pedidos do agente esperando decisão. Falha em silêncio: nunca derruba a tela. */
export async function FlowBanner() {
  let count = 0;
  try {
    // Na própria central o aviso só repetiria o que já está na tela.
    if ((await headers()).get('x-pathname')?.startsWith('/agentes')) return null;
    const access = await currentAccess();
    if (access) count = await pendingFor(access.tenantId, access.role);
  } catch (error) {
    console.error('[flow] não deu para contar os pedidos', error instanceof Error ? error.message : error);
  }
  if (count === 0) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
      <span role="status">
        {count === 1 ? '1 pedido esperando sua decisão' : `${count} pedidos esperando sua decisão`}
      </span>
      <Link href="/agentes" className="rounded-md border border-current px-3 py-1.5 font-medium">
        Ver pedidos
      </Link>
    </div>
  );
}
