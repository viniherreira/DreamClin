'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Na própria central o aviso só repetiria a tela. A decisão é no navegador: ao
 * navegar, o layout do servidor não é desenhado de novo.
 */
export function FlowBannerAviso({ count }: { count: number }) {
  if (usePathname().startsWith('/agentes')) return null;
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
