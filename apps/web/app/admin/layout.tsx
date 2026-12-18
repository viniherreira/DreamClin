import type { Metadata } from 'next';
import Link from 'next/link';
import { UserButton } from '@clerk/nextjs';
import { auth } from '@clerk/nextjs/server';
import { ArrowUpRight } from 'lucide-react';
import { prisma } from '@clinicaiq/db';
import { Logo } from '@/components/logo';
import { AuthProvider } from '@/components/auth-provider';
import { currentPlatformAdminEmail, requirePlatformAdmin } from '@/lib/platform-admin-server';
import { loadClinicDirectory } from '@/lib/platform-stats-server';
import { AdminSidebarNav, AdminTabsNav } from './_nav';
import { AdminPalette } from './_palette';

export const metadata: Metadata = {
  title: { default: 'Painel', template: '%s · Painel do DreamClin' },
  robots: { index: false, follow: false },
};

// Números de todas as clínicas: sempre lidos na hora, nunca do cache.
export const dynamic = 'force-dynamic';

/**
 * O console de quem cuida do DreamClin: menu lateral, busca (Ctrl+K) e as
 * páginas. Fica fora do `(app)` porque a moldura de lá exige uma clínica, e a
 * conta admin não precisa ter uma.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdmin();
  const { userId } = await auth();
  const [temClinica, email, diretorio] = await Promise.all([
    // O admin que também está numa clínica volta para ela por aqui.
    userId
      ? prisma.user.findFirst({ where: { clerkUserId: userId, active: true }, select: { id: true } }).then(Boolean)
      : Promise.resolve(false),
    currentPlatformAdminEmail(),
    loadClinicDirectory(),
  ]);

  // <a>, e não <Link>: a rota grava a escolha, e o Link a chamaria ao pré-carregar.
  const abrirClinica = temClinica && (
    <a
      href="/escolher/ir?para=clinica"
      className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-surface-alt hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
      Abrir minha clínica
    </a>
  );

  return (
    <AuthProvider>
      <div className="min-h-screen bg-canvas lg:flex">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface lg:flex">
          <div className="flex h-14 items-center gap-3 px-5">
            <Link href="/admin" aria-label="Painel do DreamClin" className="rounded focus-visible:outline-2 focus-visible:outline-ring">
              <Logo />
            </Link>
          </div>
          <p className="px-5 pb-2 pt-4 text-xs text-muted-foreground">Painel do DreamClin</p>
          <AdminSidebarNav />
          <div className="mt-auto space-y-1 border-t border-border p-3">
            {abrirClinica}
            <div className="flex items-center gap-2.5 px-2.5 py-1.5">
              <UserButton />
              <span className="min-w-0 truncate text-xs text-muted-foreground" title={email ?? undefined}>
                {email}
              </span>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
            <div className="flex h-14 items-center gap-3 px-4 sm:px-6 lg:px-8">
              <Link href="/admin" aria-label="Painel do DreamClin" className="lg:hidden">
                <Logo />
              </Link>
              <div className="flex flex-1 justify-end md:justify-start">
                <AdminPalette clinics={diretorio} />
              </div>
              <div className="lg:hidden">
                <UserButton />
              </div>
            </div>
          </header>
          <AdminTabsNav />
          <main>{children}</main>
        </div>
      </div>
    </AuthProvider>
  );
}
