'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, History, LayoutDashboard, Wallet, type LucideIcon } from 'lucide-react';

/** As seções do painel, na ordem do menu. */
export const ADMIN_SECOES: { href: string; label: string; icon: LucideIcon; exato?: boolean }[] = [
  { href: '/admin', label: 'Visão geral', icon: LayoutDashboard, exato: true },
  { href: '/admin/clinicas', label: 'Clínicas', icon: Building2 },
  { href: '/admin/receita', label: 'Receita', icon: Wallet },
  { href: '/admin/atividade', label: 'Atividade', icon: History },
];

function ativo(pathname: string, href: string, exato?: boolean) {
  return exato ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

/** O menu da lateral, no computador. */
export function AdminSidebarNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Seções do painel" className="space-y-0.5 px-3">
      {ADMIN_SECOES.map(({ href, label, icon: Icon, exato }) => {
        const atual = ativo(pathname, href, exato);
        return (
          <Link
            key={href}
            href={href}
            aria-current={atual ? 'page' : undefined}
            className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ${
              atual ? 'bg-surface-alt font-medium text-heading' : 'text-muted-foreground hover:bg-surface-alt/70 hover:text-foreground'
            }`}
          >
            <Icon className={`h-4 w-4 shrink-0 ${atual ? 'text-primary' : ''}`} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** O mesmo menu em abas, embaixo do topo, no celular e no tablet. */
export function AdminTabsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Seções do painel" className="flex gap-1 overflow-x-auto border-b border-border bg-surface px-4 lg:hidden">
      {ADMIN_SECOES.map(({ href, label, exato }) => {
        const atual = ativo(pathname, href, exato);
        return (
          <Link
            key={href}
            href={href}
            aria-current={atual ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
              atual ? 'border-primary font-medium text-heading' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
