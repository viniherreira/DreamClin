import { CalendarDays, KanbanSquare, ShieldCheck, Sparkles } from 'lucide-react';
import { AuthProvider } from '@/components/auth-provider';
import { Logo } from '@/components/logo';
import { TRIAL_DAYS } from '@/lib/subscription';

const FEATURES = [
  { icon: CalendarDays, title: 'Agenda e prontuário', desc: 'Por profissional, com confirmação no WhatsApp oficial e orçamentos por link.' },
  { icon: KanbanSquare, title: 'CRM que anda sozinho', desc: 'Quem chama vira lead; agendou, o card passa de funil.' },
  { icon: ShieldCheck, title: 'Seguro e LGPD', desc: 'CPF e telefone cifrados no banco (AES-256), com chave por clínica.' },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <main id="main-content" className="flex min-h-[100dvh] bg-background">
        {/* Brand panel */}
        <aside className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-brand-gradient p-12 text-white lg:flex xl:p-16">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-white/5 blur-3xl" aria-hidden="true" />

          <div className="relative">
            <Logo size="md" tone="white" />
          </div>

          <div className="relative max-w-md">
            <div className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium backdrop-blur">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> {TRIAL_DAYS} dias grátis, sem cartão
            </div>
            <h1 className="text-3xl font-semibold leading-tight tracking-tight text-white xl:text-4xl">
              Do primeiro “oi” no WhatsApp ao tratamento fechado.
            </h1>
            <p className="mt-3 text-white/80">
              Agenda, prontuário, orçamentos e CRM num só sistema, com acessibilidade e segurança de verdade.
            </p>

            <ul className="mt-8 space-y-4">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/15 backdrop-blur">
                    <f.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">{f.title}</p>
                    <p className="text-sm text-white/75">{f.desc}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <p className="relative text-xs text-white/60">© {new Date().getFullYear()} DreamClin</p>
        </aside>

        {/* Form */}
        <div className="flex min-w-0 flex-1 items-center justify-center px-5 py-6 sm:p-10">
          <div className="w-full max-w-sm animate-fade-in-up">{children}</div>
        </div>
      </main>
    </AuthProvider>
  );
}
