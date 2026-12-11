'use client';

import { useState, useTransition } from 'react';
import { decidirConexao } from './actions';

export function Decisao({ params, podeAutorizar }: { params: Record<string, string>; podeAutorizar: boolean }) {
  const [erro, setErro] = useState('');
  const [enviando, comecar] = useTransition();

  const decidir = (autorizar: boolean) =>
    comecar(async () => {
      setErro('');
      try {
        const r = await decidirConexao(params, autorizar);
        if (r.ok) window.location.assign(r.url);
        else setErro(r.erro);
      } catch {
        setErro('Sem conexão. Tente de novo.');
      }
    });

  return (
    <div className="space-y-3">
      <p role="alert" className="text-sm text-destructive">
        {erro}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-outline btn-md" disabled={enviando} onClick={() => decidir(false)}>
          {podeAutorizar ? 'Cancelar' : 'Voltar ao riaflo'}
        </button>
        {podeAutorizar && (
          <button type="button" className="btn-primary btn-md" disabled={enviando} onClick={() => decidir(true)}>
            Autorizar
          </button>
        )}
      </div>
    </div>
  );
}
