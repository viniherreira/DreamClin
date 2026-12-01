'use client';

import { useId, useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';

/**
 * Canais › o link de WhatsApp para os anúncios do Google. A clínica cola o
 * link no anúncio e o sufixo na conta do Google Ads; quem chamar pelo
 * WhatsApp entra no funil com a origem Google e a campanha do anúncio.
 */
export function GoogleWhatsAppLink({ url, suffix, whatsappReady }: { url: string; suffix: string; whatsappReady: boolean }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-t`} className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
          <Link2 className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-t`} className="text-sm font-semibold">
            Link do WhatsApp para os anúncios do Google
          </h2>
          <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">
            Quem tocar no anúncio cai no WhatsApp da clínica com a mensagem pronta e entra no funil com a origem Google e a campanha do anúncio. A aba
            Google de Anúncios passa a mostrar quem agendou e fechou.
          </p>
        </div>
      </div>

      {!whatsappReady && (
        <p role="note" className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          Conecte primeiro o WhatsApp da clínica, aqui em cima. Sem ele, o link não tem para onde levar.
        </p>
      )}

      <ol className="mt-4 space-y-4 text-sm">
        <li>
          <p className="font-medium">1. Use este link como URL final do anúncio (ou de um sitelink)</p>
          <CopyField value={url} label="o link" />
        </li>
        <li>
          <p className="font-medium">2. No Google Ads, cole isto em Administrador › Configurações da conta › Sufixo do URL final</p>
          <CopyField value={suffix} label="o sufixo" />
          <p className="mt-1 text-xs text-muted-foreground">É feito uma vez só e vale para todas as campanhas. É ele que diz ao CRM de qual campanha e anúncio a pessoa veio.</p>
        </li>
        <li>
          <p className="font-medium">3. Pronto</p>
          <p className="text-muted-foreground">
            A mensagem pronta leva um código curto (por exemplo, “cód. G-7K2PQ”). Se a pessoa apagar o código mas deixar “vi o anúncio no Google”, o lead
            ainda entra como Google, só que sem a campanha.
          </p>
        </li>
      </ol>
    </section>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="mt-1.5 flex min-w-0 items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-surface-alt px-3 py-2 font-mono text-xs">{value}</code>
      <button
        type="button"
        className="btn-ghost btn-sm shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setOk(true);
            setTimeout(() => setOk(false), 1500);
          } catch {
            // Sem permissão de área de transferência: a pessoa copia à mão.
          }
        }}
        aria-label={ok ? `${label} copiado` : `Copiar ${label}`}
      >
        {ok ? <Check className="h-4 w-4 text-success" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        {ok ? 'Copiado' : 'Copiar'}
      </button>
    </div>
  );
}
