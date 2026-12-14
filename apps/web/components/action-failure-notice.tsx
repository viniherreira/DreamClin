'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { ACTION_FAILURE_EVENT } from './use-transition';

/** O aviso de que uma ação não chegou a responder. Fica até fechar ou trocar de página. */
export function ActionFailureNotice() {
  const pathname = usePathname();
  const [aviso, setAviso] = useState<{ newVersion: boolean } | null>(null);

  useEffect(() => {
    const ouvir = (e: Event) => setAviso((e as CustomEvent<{ newVersion: boolean }>).detail);
    window.addEventListener(ACTION_FAILURE_EVENT, ouvir);
    return () => window.removeEventListener(ACTION_FAILURE_EVENT, ouvir);
  }, []);
  useEffect(() => {
    setAviso(null);
  }, [pathname]);

  return (
    // A região existe desde o começo: leitor de tela só anuncia o que muda dentro dela.
    <div role="alert" className="pointer-events-none fixed inset-x-0 bottom-4 z-[90] flex justify-center px-4 print:hidden">
      {aviso && (
        <div className="pointer-events-auto flex max-w-md items-start gap-3 rounded-xl border border-destructive/40 bg-surface px-4 py-3 text-sm text-foreground shadow-2xl">
          <div className="min-w-0">
            <p className="font-medium">{aviso.newVersion ? 'O DreamClin foi atualizado' : 'Não deu certo agora'}</p>
            <p className="mt-0.5 text-muted-foreground">
              {aviso.newVersion
                ? 'Copie o que você escreveu e recarregue a página para continuar.'
                : 'Confira a internet. Antes de repetir, veja se a ação já aparece na tela.'}
            </p>
            {aviso.newVersion && (
              <button type="button" onClick={() => window.location.reload()} className="btn-outline btn-sm mt-2">
                Recarregar
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAviso(null)}
            aria-label="Fechar aviso"
            className="-mr-1 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
