'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTransition } from '@/components/use-transition';
import { addNoteAction, deleteNoteAction, type AdminResult } from './actions';

type Nota = { id: string; body: string; authorEmail: string; quando: string };

/**
 * As notas internas da ficha: o que a equipe do DreamClin combinou ou ouviu da
 * clínica. A clínica nunca vê. Apagar pede confirmação na própria nota.
 */
export function AdminNotes({ tenantId, notas }: { tenantId: string; notas: Nota[] }) {
  const [pendente, iniciar] = useTransition();
  const [texto, setTexto] = useState('');
  const [apagando, setApagando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<AdminResult | null>(null);

  const salvar = () =>
    iniciar(async () => {
      const r = await addNoteAction(tenantId, texto);
      setAviso(r);
      if (r.ok) setTexto('');
    });

  const apagar = (id: string) =>
    iniciar(async () => {
      const r = await deleteNoteAction(tenantId, id);
      setAviso(r);
      setApagando(null);
    });

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="nota-interna" className="sr-only">
          Nova nota interna
        </label>
        <textarea
          id="nota-interna"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && texto.trim() && !pendente) salvar();
          }}
          rows={3}
          maxLength={2000}
          placeholder="Ligação, combinado, motivo de um cancelamento"
          className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">Só o painel vê</span>
          <button type="button" onClick={salvar} disabled={!texto.trim() || pendente} className="btn-primary btn-sm">
            Salvar nota
          </button>
        </div>
      </div>

      <p aria-live="polite" className={`text-sm ${aviso && !aviso.ok ? 'text-destructive' : 'text-muted-foreground'} ${aviso ? '' : 'sr-only'}`}>
        {aviso?.message}
      </p>

      {notas.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {notas.map((n) => (
            <li key={n.id} className="py-3">
              <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
              <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {n.authorEmail} · {n.quando}
                </span>
                {apagando === n.id ? (
                  <span className="flex items-center gap-1" role="group" aria-label="Confirmar exclusão da nota">
                    <button
                      type="button"
                      onClick={() => apagar(n.id)}
                      disabled={pendente}
                      className="rounded px-1.5 py-0.5 text-destructive hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      Apagar
                    </button>
                    <button
                      type="button"
                      onClick={() => setApagando(null)}
                      className="rounded px-1.5 py-0.5 hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      Manter
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setApagando(n.id)}
                    aria-label="Apagar nota"
                    className="rounded p-1 hover:bg-surface-alt hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
