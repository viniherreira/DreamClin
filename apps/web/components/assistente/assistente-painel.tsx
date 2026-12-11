'use client';

import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Sparkles, X, Plus, Send } from 'lucide-react';
import { bolhas, type Bolha } from './mensagens';
import { TextoFormatado } from './texto-formatado';
import { semMarcas } from './formato';

const SEM_CONEXAO = 'Sem conexão. Verifique a internet e tente de novo.';
const SUGESTOES = [
  'Quem vem amanhã?',
  'Quem está devendo?',
  'Quais orçamentos estão sem resposta há mais de 7 dias?',
  'Quanto entrou este mês?',
];

export function AssistentePainel() {
  const [aberto, setAberto] = useState(false);
  const [conversaId, setConversaId] = useState<string | undefined>();
  const [lista, setLista] = useState<Bolha[]>([]);
  const [recentes, setRecentes] = useState<{ id: string; titulo: string }[]>([]);
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  const fimRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const ocupadoRef = useRef(false);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ block: 'end' });
  }, [lista]);
  useEffect(() => {
    if (!aberto) return;
    fetch('/api/assistente/conversas')
      .then((r) => (r.ok ? r.json() : { conversas: [] }))
      .then((d) => setRecentes(d.conversas ?? []))
      .catch(() => setRecentes([]));
  }, [aberto, conversaId]);

  async function abrirConversa(id: string) {
    try {
      const r = await fetch(`/api/assistente/conversas?id=${encodeURIComponent(id)}`);
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setConversaId(undefined);
        setLista([{ autor: 'assistente', texto: d.erro ?? 'Não foi possível abrir essa conversa.' }]);
        return;
      }
      const d = await r.json();
      setConversaId(id);
      setLista(bolhas(d.mensagens ?? []));
    } catch {
      setLista([{ autor: 'assistente', texto: 'Não foi possível abrir essa conversa.' }]);
    }
  }

  async function perguntar(pergunta: string) {
    if (!pergunta.trim() || ocupadoRef.current) return;
    ocupadoRef.current = true;
    setTexto('');
    setOcupado(true);
    setAnuncio('Consultando…');
    setLista((l) => [...l, { autor: 'voce', texto: pergunta }, { autor: 'assistente', texto: '' }]);
    let visivel = '';
    try {
      const r = await fetch('/api/assistente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pergunta, conversaId }),
      });
      const d = (await r.json().catch(() => ({}))) as { erro?: string; texto?: string; conversaId?: string };
      if (d.conversaId) setConversaId(d.conversaId);
      visivel = r.ok ? d.texto || 'Sem resposta. Tente de novo.' : (d.erro ?? 'Não foi possível responder agora.');
    } catch {
      // Falha de rede no navegador vem em inglês: usa a nossa.
      visivel = SEM_CONEXAO;
    } finally {
      setLista((l) => [...l.slice(0, -1), { autor: 'assistente', texto: visivel }]);
      setAnuncio(semMarcas(visivel));
      ocupadoRef.current = false;
      setOcupado(false);
      inputRef.current?.focus();
    }
  }

  return (
    <Dialog.Root open={aberto} onOpenChange={setAberto}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="btn-primary btn-md fixed bottom-5 right-5 z-30 gap-2 rounded-full shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Sparkles aria-hidden="true" className="h-4 w-4" />
          Assistente
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/40 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl focus:outline-none"
          aria-describedby="assistente-descricao"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <header className="flex items-center justify-between border-b border-border px-4 py-3">
            <Dialog.Title className="text-base font-semibold">Assistente</Dialog.Title>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setConversaId(undefined);
                  setLista([]);
                }}
                disabled={ocupado}
                className="rounded-lg p-2 text-muted-foreground hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                aria-label="Nova conversa"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
              </button>
              <Dialog.Close
                className="rounded-lg p-2 text-muted-foreground hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label="Fechar o assistente"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </Dialog.Close>
            </div>
          </header>
          <Dialog.Description id="assistente-descricao" className="sr-only">
            Assistente virtual. Pergunte sobre a agenda, os pacientes e o financeiro. Só consulta, não altera nada.
          </Dialog.Description>

          <div
            className="flex-1 space-y-3 overflow-y-auto px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
            role="region"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- área rolável precisa de foco pelo teclado (axe scrollable-region-focusable)
            tabIndex={0}
            aria-label="Conversa com o assistente"
          >
            {lista.length === 0 && (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Sou uma assistente virtual. Pergunte sobre a agenda, os pacientes e o financeiro: só consulto, não
                  altero nada. Posso errar, e não dou orientação clínica.
                </p>
                <ul className="space-y-2">
                  {SUGESTOES.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        onClick={() => perguntar(s)}
                        className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
                {recentes.length > 0 && (
                  <nav aria-label="Conversas recentes">
                    <h2 className="mb-1 text-xs font-medium text-muted-foreground">Recentes</h2>
                    <ul className="space-y-1">
                      {recentes.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => abrirConversa(c.id)}
                            className="w-full truncate rounded-lg px-2 py-1 text-left text-sm hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {c.titulo}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
              </div>
            )}
            {lista.map((b, i) => (
              <div
                key={i}
                className={
                  b.autor === 'voce'
                    ? 'ml-8 whitespace-pre-wrap rounded-lg bg-primary/10 px-3 py-2 text-sm'
                    : 'mr-4 text-sm'
                }
              >
                <span className="sr-only">{b.autor === 'voce' ? 'Você: ' : 'Assistente: '}</span>
                {b.autor === 'voce' || !b.texto ? (
                  b.texto || (ocupado && i === lista.length - 1 ? 'Consultando…' : '')
                ) : (
                  <TextoFormatado texto={b.texto} />
                )}
              </div>
            ))}
            <div ref={fimRef} />
          </div>
          <div role="status" aria-live="polite" className="sr-only">
            {anuncio}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              perguntar(texto);
            }}
            className="flex gap-2 border-t border-border p-3"
          >
            <label htmlFor="assistente-pergunta" className="sr-only">
              Sua pergunta
            </label>
            <input
              id="assistente-pergunta"
              ref={inputRef}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={2000}
              placeholder="Ex.: quem vem amanhã?"
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              readOnly={ocupado}
              aria-disabled={ocupado}
            />
            <button
              type="submit"
              disabled={ocupado || !texto.trim()}
              className="btn-primary btn-md disabled:opacity-50"
              aria-label="Enviar pergunta"
            >
              <Send aria-hidden="true" className="h-4 w-4" />
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
