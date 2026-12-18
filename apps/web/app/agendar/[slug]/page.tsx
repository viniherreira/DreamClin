import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LogoMark } from '@/components/logo';
import { clinicNow } from '@/lib/availability';
import { getBookingInfo } from './actions';
import { BookingFlow } from './booking-flow';
import { firstLetters } from '@/lib/initials';
import { linkOwner } from '@/lib/referrals-server';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const info = await getBookingInfo((await params).slug);
  return {
    title: info ? `Agendar horário · ${info.name}` : 'Agendamento online',
    robots: { index: false },
  };
}

/** A página pública de agendamento de uma clínica: /agendar/[endereço da clínica]. */
export default async function AgendarPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ indicacao?: string | string[] }> }) {
  const [{ slug }, { indicacao }] = await Promise.all([params, searchParams]);
  const info = await getBookingInfo(slug);
  if (!info) notFound();
  const dono = info.paused ? null : await linkOwner(indicacao).catch(() => null);
  const indicadoPor = dono?.slug === slug ? dono.firstName : null;

  return (
    <div className="min-h-[100dvh] bg-canvas text-foreground">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-4 sm:px-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-base font-bold text-primary-hover" aria-hidden="true">
            {firstLetters(info.name, 2)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{info.name}</p>
            {info.address && <p className="truncate text-xs text-muted-foreground">{info.address}</p>}
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        {info.paused ? (
          <div className="rounded-xl border border-border bg-surface p-6">
            <h1 className="text-xl font-bold tracking-tight">Agendamento online indisponível no momento</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Para marcar seu horário, fale direto com a clínica
              {info.phone ? (
                <>
                  {' '}pelo telefone <span className="font-medium text-foreground tabular-nums">{info.phone}</span>
                </>
              ) : null}
              .
            </p>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-tight">Agende seu horário</h1>
            <p className="mt-1 text-sm text-muted-foreground">Escolha o profissional, o dia e o horário. A confirmação chega pelo WhatsApp.</p>
            {indicadoPor && <p className="mt-4 w-fit rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-primary-hover">Você veio por indicação de {indicadoPor}</p>}
            <BookingFlow
              slug={slug}
              units={info.units}
              professionals={info.professionals}
              procedures={info.procedures}
              today={clinicNow().date}
              maxDaysAhead={info.maxDaysAhead}
              referral={indicadoPor ? String(indicacao) : null}
            />
          </>
        )}
      </main>

      <footer className="mx-auto flex max-w-3xl items-center justify-center gap-2 px-4 pb-8 text-xs text-muted-foreground">
        <LogoMark size="xs" />
        <span>Agendamento por DreamClin</span>
        <span aria-hidden="true">·</span>
        <a href="/privacidade" className="underline underline-offset-2 hover:text-foreground">
          Privacidade
        </a>
      </footer>
    </div>
  );
}
