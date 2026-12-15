'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ClinicTemplateEditor, MetaStatusBadge, rejectionText } from '@/components/clinic-template-editor';
import { useTransition } from '@/components/use-transition';
import { setBirthdayOn, submitClinicText, type ClinicTemplatesData } from '../clinic-template-actions';

/** Orçamento e aniversário pelo WhatsApp oficial: o texto, a situação na Meta e o liga/desliga do parabéns. */
export function ClinicTemplatesPanel({ data }: { data: ClinicTemplatesData }) {
  const router = useRouter();
  const [ligado, setLigado] = useState(data.birthday.on);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function mudar(on: boolean) {
    setErro(null);
    setLigado(on);
    start(async () => {
      const r = await setBirthdayOn(on);
      if (!r.ok) {
        setLigado(!on);
        setErro(r.message);
      } else router.refresh();
    });
  }

  return (
    <section aria-labelledby="modelos-clinica" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="modelos-clinica" className="text-base font-semibold">
          Orçamento e aniversário pelo WhatsApp
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          A Meta precisa aprovar cada texto antes do primeiro envio. Ela cobra por mensagem enviada, direto na conta do WhatsApp da clínica.
        </p>
      </div>

      <div className="space-y-3 px-5 py-5">
        <Cabecalho titulo="Orçamento" quando="Sai quando você clica em Mandar pelo WhatsApp da clínica, dentro do orçamento." view={data.quote} />
        <ClinicTemplateEditor purpose="QUOTE_SENT" initial={data.quote.draft} onSubmit={(t) => submitClinicText('QUOTE_SENT', t)} onDone={() => router.refresh()} />
      </div>

      <div className="space-y-3 border-t border-border px-5 py-5">
        <Cabecalho titulo="Aniversário" quando="Uma vez por ano, no dia, por volta das 9h. Não vai para quem pediu para não receber." view={data.birthday} />
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={ligado}
            disabled={pending}
            onChange={(e) => mudar(e.target.checked)}
            className="h-4 w-4 rounded border-border text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
          Mandar parabéns sozinho
        </label>
        {ligado && !data.birthday.hasApproved && <p className="text-sm text-warning">Ligado, mas só começa a sair quando a Meta aprovar o texto.</p>}
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        <ClinicTemplateEditor purpose="BIRTHDAY" initial={data.birthday.draft} onSubmit={(t) => submitClinicText('BIRTHDAY', t)} onDone={() => router.refresh()} />
      </div>
    </section>
  );
}

function Cabecalho({ titulo, quando, view }: { titulo: string; quando: string; view: ClinicTemplatesData['quote'] }) {
  const situacao = view.latest?.status ?? 'NONE';
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">{titulo}</h3>
        <MetaStatusBadge status={situacao} />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{quando}</p>
      {situacao === 'REJECTED' && view.latest?.rejectedReason && (
        <p className="mt-1 text-sm text-destructive">Motivo da recusa: {rejectionText(view.latest.rejectedReason)}. Mude o texto e mande de novo.</p>
      )}
      {view.hasApproved && situacao !== 'APPROVED' && <p className="mt-1 text-xs text-muted-foreground">Enquanto isso, vale o último texto aprovado.</p>}
    </div>
  );
}
