import type { Metadata } from 'next';
import Link from 'next/link';
import { UserButton } from '@clerk/nextjs';
import { auth } from '@clerk/nextjs/server';
import { prisma } from '@clinicaiq/db';
import { Logo } from '@/components/logo';
import { AuthProvider } from '@/components/auth-provider';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';

export const metadata: Metadata = {
  title: 'Admin',
  robots: { index: false, follow: false },
};

// Números de todas as clínicas: sempre lidos na hora, nunca do cache.
export const dynamic = 'force-dynamic';

/**
 * O painel de quem cuida do DreamClin. Fica fora do `(app)` porque a moldura de
 * lá exige uma clínica, e a conta admin não precisa ter uma.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdmin();
  const { userId } = await auth();
  // O admin que também está numa clínica volta para ela por aqui.
  const temClinica = userId
    ? Boolean(await prisma.user.findFirst({ where: { clerkUserId: userId, active: true }, select: { id: true } }))
    : false;
  return (
    <AuthProvider>
      <div className="min-h-screen bg-background">
        <header className="border-b border-border bg-surface">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3">
            <div className="flex items-center gap-3">
              <Link href="/admin" aria-label="Painel do DreamClin">
                <Logo />
              </Link>
              <span className="rounded-full bg-surface-alt px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                Admin
              </span>
            </div>
            <div className="flex items-center gap-3">
              {temClinica && (
                // <a>: a rota grava a escolha, e o <Link> a chamaria ao pré-carregar.
                <a href="/escolher/ir?para=clinica" className="btn-ghost btn-md">
                  Abrir minha clínica
                </a>
              )}
              <UserButton />
            </div>
          </div>
        </header>
        <main>{children}</main>
      </div>
    </AuthProvider>
  );
}
