'use client';

import { useState } from 'react';
import { useTransition } from '@/components/use-transition';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Pencil, Download, Trash2, CheckCircle2, RotateCcw, FileSignature, Send } from 'lucide-react';
import { ShareLink } from '@/components/share-link';
import { acceptQuote, reopenQuote, deleteQuote, markQuoteSent, sendQuoteOnWhatsApp } from '../actions';

interface Props {
  quoteId: string;
  status: string;
  /** Link público; nulo quando o envio por link não está liberado. */
  share: { url: string; phone: string; text: string; official: boolean } | null;
}

export function QuoteDetailActions({ quoteId, status, share }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mandado, setMandado] = useState(false);

  const isDraft = status === 'DRAFT';
  const isAccepted = status === 'ACCEPTED';
  const isRejected = status === 'REJECTED';
  const podeEnviar = Boolean(share) && (isDraft || status === 'SENT' || status === 'VIEWED');

  function approve() {
    startTransition(async () => {
      setErro('');
      const r = await acceptQuote(quoteId);
      if (!r.ok && r.message) setErro(r.message);
      router.refresh();
    });
  }

  // O link só aceita resposta depois que o orçamento sai do rascunho.
  function abrirEnvio() {
    if (enviando) return setEnviando(false);
    startTransition(async () => {
      setErro('');
      const r = await markQuoteSent(quoteId);
      if (!r.ok) {
        setErro(r.message ?? 'Não foi possível preparar o envio. Tente de novo.');
        return;
      }
      setEnviando(true);
      router.refresh();
    });
  }

  function mandarPeloWhatsApp() {
    startTransition(async () => {
      setErro('');
      const r = await sendQuoteOnWhatsApp(quoteId);
      if (r.ok) setMandado(true);
      else setErro(r.message ?? 'O envio falhou. Tente de novo.');
    });
  }

  function reopen() {
    startTransition(async () => {
      setErro('');
      setEnviando(false);
      const r = await reopenQuote(quoteId);
      if (!r.ok && r.message) setErro(r.message);
      router.refresh();
    });
  }

  // Só volta para a lista quando excluiu de verdade; senão mostra o motivo.
  function remove() {
    startTransition(async () => {
      setErro('');
      const r = await deleteQuote(quoteId);
      if (!r.ok) {
        setErro(`Não foi possível excluir: ${r.message}`);
        setConfirmDelete(false);
        return;
      }
      router.push('/orcamentos');
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!isAccepted && !isRejected && (
        <button type="button" onClick={approve} disabled={isPending} className="btn-primary btn-md">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {isPending ? 'Aguarde…' : 'Aprovar orçamento'}
        </button>
      )}

      {podeEnviar && (
        <button type="button" onClick={abrirEnvio} disabled={isPending} aria-expanded={enviando} className="btn-outline btn-md">
          <Send className="h-4 w-4" aria-hidden="true" /> Enviar ao paciente
        </button>
      )}

      {isAccepted && (
        <>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-success/10 px-3 py-2 text-sm font-medium text-success">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Aprovado
          </span>
          <button type="button" onClick={reopen} disabled={isPending} className="btn-outline btn-md">
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reabrir
          </button>
        </>
      )}

      <a href={`/orcamentos/${quoteId}/pdf`} target="_blank" rel="noopener noreferrer" className="btn-outline btn-md">
        <Download className="h-4 w-4" aria-hidden="true" /> PDF do orçamento
      </a>

      {/* Contrato de um orçamento recusado ou vencido não tem o que formalizar. */}
      {!isRejected && status !== 'EXPIRED' && (
        <a
          href={`/orcamentos/${quoteId}/contrato`}
          target="_blank"
          rel="noopener noreferrer"
          className={isAccepted ? 'btn-primary btn-md' : 'btn-outline btn-md'}
        >
          <FileSignature className="h-4 w-4" aria-hidden="true" /> Contrato
        </a>
      )}

      {isDraft && (
        <Link href={`/orcamentos/${quoteId}/editar`} className="btn-outline btn-md">
          <Pencil className="h-4 w-4" aria-hidden="true" /> Editar
        </Link>
      )}

      {!isDraft && !isAccepted && (
        <button type="button" onClick={reopen} disabled={isPending} className="btn-outline btn-md">
          <Pencil className="h-4 w-4" aria-hidden="true" /> Reabrir para editar
        </button>
      )}

      {confirmDelete ? (
        <span className="ml-auto inline-flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Excluir?</span>
          <button type="button" onClick={() => setConfirmDelete(false)} className="btn-outline btn-sm">Não</button>
          <button type="button" disabled={isPending} onClick={remove} className="btn-danger btn-sm">Sim</button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          aria-label="Excluir orçamento"
          className="btn-ghost btn-md ml-auto hover:!bg-destructive/10 hover:!text-destructive"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Excluir
        </button>
      )}

      {enviando && podeEnviar && share && (
        <section aria-label="Enviar ao paciente" className="w-full space-y-3 rounded-xl border border-border bg-surface p-4">
          <p className="text-sm text-muted-foreground">
            O paciente abre o link, vê os itens e o valor, e aceita ou recusa. A resposta aparece aqui no orçamento.
          </p>
          {share.official && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={mandarPeloWhatsApp} disabled={isPending || mandado} className="btn-primary btn-md">
                <Send className="h-4 w-4" aria-hidden="true" /> {mandado ? 'Enviado' : 'Mandar pelo WhatsApp da clínica'}
              </button>
              <p aria-live="polite" className="text-sm text-muted-foreground">
                {mandado ? 'A mensagem saiu do número da clínica. Acompanhe a entrega na tela WhatsApp.' : 'Ou mande você mesmo:'}
              </p>
            </div>
          )}
          <ShareLink url={share.url} phone={share.phone} text={share.text} />
        </section>
      )}

      {erro && (
        <p role="alert" className="w-full text-right text-sm text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
