import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { MessageCircle } from 'lucide-react';
import { LogoMark } from '@/components/logo';
import { firstLetters } from '@/lib/initials';
import { clientIp } from '@/lib/rate-limit';
import { googleLinkInfo, recordGoogleClick } from '@/crm/google-link';
import { googleMessage, isAdClick, readClickParams, whatsappUrl } from '@/crm/google-link-rules';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Falar no WhatsApp',
  robots: { index: false, follow: false },
};

/**
 * O link de WhatsApp dos anúncios do Google: /whatsapp/<endereço da clínica>.
 * Quem chega pelo anúncio (o Google põe `gclid` e, com o sufixo da conta, a
 * campanha e o anúncio no link) ganha um código curto na mensagem pronta;
 * quando a mensagem chega, o CRM sabe de qual campanha a pessoa veio.
 * A página abre o WhatsApp sozinha e tem o botão, para quando não abrir.
 */
export default async function WhatsAppLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const info = await googleLinkInfo(slug);
  if (!info) notFound();

  const clique = readClickParams(sp);
  const code = info.track && info.displayPhone && isAdClick(clique) ? await recordGoogleClick(info.tenantId, clique, new Date(), clientIp(await headers())) : null;
  const wa = whatsappUrl(info.displayPhone, googleMessage(code));

  return (
    <div className="flex min-h-[100dvh] flex-col bg-canvas text-foreground">
      {wa && <meta httpEquiv="refresh" content={`1;url=${wa}`} />}
      <main id="main-content" className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-12 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-lg font-bold text-primary-hover" aria-hidden="true">
          {firstLetters(info.name, 2)}
        </div>
        <h1 className="mt-4 text-xl font-bold tracking-tight">{info.name}</h1>
        {wa ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">Abrindo o WhatsApp da clínica. Se não abrir, toque no botão.</p>
            <a href={wa} className="btn-primary btn-md mt-6 inline-flex items-center gap-2">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Falar no WhatsApp
            </a>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">O WhatsApp da clínica não está disponível agora. Tente de novo mais tarde.</p>
        )}
      </main>
      <footer className="flex items-center justify-center gap-2 px-4 pb-8 text-xs text-muted-foreground">
        <LogoMark size="xs" />
        <span>DreamClin</span>
        <span aria-hidden="true">·</span>
        <a href="/privacidade" className="underline underline-offset-2 hover:text-foreground">
          Privacidade
        </a>
      </footer>
    </div>
  );
}
