'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ClinicTemplateEditor, MetaStatusBadge, rejectionText } from '@/components/clinic-template-editor';
import { useTransition } from '@/components/use-transition';
import { setBirthdayOn, setReturnOn, submitClinicText, type ClinicTemplatesData } from '../clinic-template-actions';

/** Orçamento, aniversário, retorno, prótese, indicação e avaliação pelo WhatsApp oficial: o texto, a situação na Meta e o liga/desliga. */
export function ClinicTemplatesPanel({ data }: { data: ClinicTemplatesData }) {
  const router = useRouter();

  return (
    <section aria-labelledby="modelos-clinica" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="modelos-clinica" className="text-base font-semibold">
          Textos da clínica pelo WhatsApp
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
        <LigaDesliga rotulo="Mandar parabéns sozinho" inicial={data.birthday.on} aprovado={data.birthday.hasApproved} salvar={setBirthdayOn} />
        <ClinicTemplateEditor purpose="BIRTHDAY" initial={data.birthday.draft} onSubmit={(t) => submitClinicText('BIRTHDAY', t)} onDone={() => router.refresh()} />
      </div>

      {data.returns && (
        <div className="space-y-3 border-t border-border px-5 py-5">
          <Cabecalho titulo="Retorno de procedimento" quando="Três dias antes da revisão e no dia de repetir, conforme o cadastro de cada procedimento. Só para quem compareceu e não tem horário marcado. Não vai para quem pediu para não receber." view={data.returns} />
          <LigaDesliga rotulo="Avisar do retorno sozinho" inicial={data.returns.on} aprovado={data.returns.hasApproved} salvar={setReturnOn} />
          <p className="text-xs text-muted-foreground">O nome do procedimento vai na mensagem, no lugar de {'{motivo}'}. Exemplo: Revisão da toxina.</p>
          <ClinicTemplateEditor purpose="RETURN" initial={data.returns.draft} onSubmit={(t) => submitClinicText('RETURN', t)} onDone={() => router.refresh()} />
        </div>
      )}

      {data.prosthesis && (
        <div className="space-y-3 border-t border-border px-5 py-5">
          <Cabecalho titulo="Prótese chegou" quando="Sai quando você clica em Avisar o paciente, dentro do pedido que voltou do laboratório. O {link} abre o agendamento online da clínica." view={data.prosthesis} />
          <ClinicTemplateEditor purpose="PROSTHESIS" initial={data.prosthesis.draft} onSubmit={(t) => submitClinicText('PROSTHESIS', t)} onDone={() => router.refresh()} />
        </div>
      )}

      {data.referral && (
        <div className="space-y-3 border-t border-border px-5 py-5">
          <Cabecalho titulo="Agradecer a indicação" quando="Sai quando você clica em Agradecer, em Indicações. O {link} é o link de indicação de quem recebe. A mensagem não diz quem foi indicado." view={data.referral} />
          <ClinicTemplateEditor purpose="REFERRAL" initial={data.referral.draft} onSubmit={(t) => submitClinicText('REFERRAL', t)} onDone={() => router.refresh()} />
        </div>
      )}

      {data.review && (
        <div className="space-y-3 border-t border-border px-5 py-5">
          <Cabecalho
            titulo="Avaliação no Google"
            quando="Sai depois do atendimento ou quando você clica em Pedir avaliação. O {link} é o do Google, cadastrado em Clínica, na seção Avaliação no Google."
            view={data.review}
          />
          <ClinicTemplateEditor purpose="REVIEW" initial={data.review.draft} onSubmit={(t) => submitClinicText('REVIEW', t)} onDone={() => router.refresh()} />
        </div>
      )}
    </section>
  );
}

function LigaDesliga({ rotulo, inicial, aprovado, salvar }: { rotulo: string; inicial: boolean; aprovado: boolean; salvar: (on: boolean) => Promise<{ ok: true } | { ok: false; message: string }> }) {
  const router = useRouter();
  const [ligado, setLigado] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function mudar(on: boolean) {
    setErro(null);
    setLigado(on);
    start(async () => {
      const r = await salvar(on);
      if (!r.ok) {
        setLigado(!on);
        setErro(r.message);
      } else router.refresh();
    });
  }

  return (
    <>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={ligado}
          disabled={pending}
          onChange={(e) => mudar(e.target.checked)}
          className="h-4 w-4 rounded border-border text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        {rotulo}
      </label>
      {ligado && !aprovado && <p className="text-sm text-warning">Aguardando a Meta: as mensagens só começam a sair quando ela aprovar o texto.</p>}
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
    </>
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
