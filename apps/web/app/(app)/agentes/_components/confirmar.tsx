'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { useId, useState, useTransition, type ReactNode } from 'react';
import type { Resposta } from '../actions';

/**
 * Botão que pede confirmação antes de escrever. O resultado volta para quem
 * chamou: o cartão pode sumir da lista, e a mensagem precisa sobreviver a ele.
 */
export function Confirmar({
  gatilho,
  classe,
  titulo,
  descricao,
  confirmar,
  comRecado = false,
  aoConfirmar,
  aoTerminar,
}: {
  gatilho: ReactNode;
  classe: string;
  titulo: string;
  descricao: string;
  confirmar: string;
  comRecado?: boolean;
  aoConfirmar: (recado: string) => Promise<Resposta>;
  aoTerminar: (resposta: Resposta) => void;
}) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [recado, setRecado] = useState('');
  const [enviando, comecar] = useTransition();

  const enviar = () =>
    comecar(async () => {
      let resposta: Resposta;
      try {
        resposta = await aoConfirmar(recado);
      } catch {
        resposta = { ok: false, erro: 'Sem conexão. Confira a lista antes de tentar de novo.' };
      }
      setAberto(false);
      setRecado('');
      aoTerminar(resposta);
    });

  return (
    <Dialog.Root open={aberto} onOpenChange={(v) => !enviando && setAberto(v)}>
      <Dialog.Trigger className={classe}>{gatilho}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-1.5rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-2xl focus:outline-none">
          <div>
            <Dialog.Title className="text-base font-semibold">{titulo}</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">{descricao}</Dialog.Description>
          </div>
          {comRecado && (
            <div>
              <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
                Recado para o agente (opcional)
              </label>
              <textarea
                id={id}
                value={recado}
                maxLength={500}
                rows={2}
                onChange={(e) => setRecado(e.target.value)}
                className="mt-1 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Dialog.Close className="btn-outline btn-md" disabled={enviando}>
              Voltar
            </Dialog.Close>
            <button type="button" className="btn-primary btn-md" onClick={enviar} disabled={enviando}>
              {enviando ? 'Enviando…' : confirmar}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
