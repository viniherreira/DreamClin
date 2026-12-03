import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { Building2, LayoutDashboard } from 'lucide-react';
import { prisma } from '@clinicaiq/db';
import { Logo } from '@/components/logo';
import { currentIsPlatformAdmin } from '@/lib/platform-admin-server';

export const metadata = { title: 'Onde você quer entrar?', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Para o admin do DreamClin que também trabalha numa clínica: escolhe, ao
 * entrar, se abre o painel ou a clínica. Quem não é admin nunca para aqui.
 */
export default async function EscolherPage() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  if (!(await currentIsPlatformAdmin())) redirect('/dashboard');

  const tenant = await prisma.tenant.findFirst({
    where: { users: { some: { clerkUserId: userId, active: true } } },
    select: { name: true },
  });
  // Sem clínica não há o que escolher.
  if (!tenant) redirect('/admin');

  // <a>, e não <Link>: a rota grava a escolha, e o Link a chamaria só de
  // aparecer na tela (pré-carregamento).
  const opcao =
    'flex items-start gap-4 rounded-xl border border-border bg-surface p-5 text-left shadow-card transition-colors hover:border-primary hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-16">
      <div className="w-full max-w-md">
        <div className="flex justify-center">
          <Logo />
        </div>
        <h1 className="mt-8 text-center text-xl font-medium text-heading">Onde você quer entrar?</h1>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Dá para trocar depois pelo menu do seu nome
        </p>
        <div className="mt-8 space-y-3">
          <a href="/escolher/ir?para=admin" className={opcao}>
            <LayoutDashboard className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
            <span>
              <span className="block font-medium">Painel do DreamClin</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">Todas as clínicas, receita e uso</span>
            </span>
          </a>
          <a href="/escolher/ir?para=clinica" className={opcao}>
            <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
            <span>
              <span className="block font-medium">{tenant.name}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">Agenda, pacientes e CRM da sua clínica</span>
            </span>
          </a>
        </div>
      </div>
    </main>
  );
}
