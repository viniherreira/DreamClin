import { LogoMark } from '@/components/logo';
import { firstLetters } from '@/lib/initials';
import { ContactForm } from './contact-form';

export interface InviteProps {
  clinic: string;
  address: string | null;
  phone: string | null;
  /** Só o primeiro nome de quem indicou. */
  firstName: string;
  /** Nulo quando a clínica não recebe contato por aqui: mostra só o telefone. */
  token: string | null;
}

export function Invite({ clinic, address, phone, firstName, token }: InviteProps) {
  return (
    <div className="min-h-[100dvh] bg-canvas text-foreground">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-lg items-center gap-3 px-4 py-4 sm:px-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-base font-bold text-primary-hover" aria-hidden="true">
            {firstLetters(clinic, 2)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{clinic}</p>
            {address && <p className="truncate text-xs text-muted-foreground">{address}</p>}
          </div>
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-lg px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight">
          {firstName} indicou a {clinic} para você
        </h1>
        {token ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">Deixe o seu nome e o WhatsApp. A clínica chama você para marcar o horário.</p>
            <ContactForm token={token} />
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Para marcar o seu horário, fale direto com a clínica
            {phone && (
              <>
                {' pelo telefone '}
                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="font-medium text-primary underline underline-offset-2">
                  {phone}
                </a>
              </>
            )}
            . Conte que veio por indicação de {firstName}.
          </p>
        )}
      </main>
      <footer className="mx-auto flex max-w-lg items-center justify-center gap-2 px-4 pb-8 text-xs text-muted-foreground">
        <LogoMark size="xs" />
        <span>Página por DreamClin</span>
        <span aria-hidden="true">·</span>
        <a href="/privacidade" className="underline underline-offset-2 hover:text-foreground">
          Privacidade
        </a>
      </footer>
    </div>
  );
}
