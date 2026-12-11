'use client';

import { Clock } from 'lucide-react';
import { useState } from 'react';
import { AutoRefresh } from '@/components/auto-refresh';
import { decidir } from '../actions';
import { Confirmar } from './confirmar';

export interface Pedido {
  id: string;
  agente: string;
  titulo: string;
  linhas: string[];
  aprovar: string;
  motivo: string;
  prazo: string;
}

export function Pedidos({ pedidos }: { pedidos: Pedido[] }) {
  const [aviso, setAviso] = useState<{ texto: string; erro: boolean } | null>(null);

  return (
    <div className="space-y-3">
      <AutoRefresh />
      {/* Sempre no documento, para o leitor de tela anunciar a mudança. */}
      <p
        role="status"
        className={
          aviso
            ? `rounded-lg border px-4 py-2.5 text-sm ${aviso.erro ? 'border-destructive/40 bg-destructive/10' : 'border-success/40 bg-success/10'}`
            : 'sr-only'
        }
      >
        {aviso?.texto}
      </p>

      {pedidos.length === 0 && (
        <div className="rounded-xl border border-border bg-surface px-5 py-10 text-center">
          <p className="font-medium">Nada esperando sua decisão</p>
          <p className="mt-1 text-sm text-muted-foreground">Quando um agente precisar de você, o pedido aparece aqui.</p>
        </div>
      )}

      <ul className="space-y-3">
        {pedidos.map((p) => (
          <li key={p.id} className="rounded-xl border border-border bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{p.agente}</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {p.prazo}
              </span>
            </div>
            <h2 className="mt-2 text-lg font-semibold tracking-tight">{p.titulo}</h2>
            {p.linhas.map((linha) => (
              <p key={linha} className="text-sm text-muted-foreground">
                {linha}
              </p>
            ))}
            <div className="mt-3 rounded-lg bg-surface-alt px-3 py-2 text-sm">
              <span className="block text-xs text-muted-foreground">Motivo que o agente deu</span>
              <span className="break-words">{p.motivo}</span>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Confirmar
                gatilho="Recusar"
                classe="btn-outline btn-md"
                titulo="Recusar este pedido?"
                descricao={`${p.titulo}. Nada muda na agenda.`}
                confirmar="Confirmar recusa"
                comRecado
                aoConfirmar={(recado) => decidir(p.id, 'reject', recado)}
                aoTerminar={(r) => setAviso({ texto: r.ok ? 'Pedido recusado.' : r.erro, erro: !r.ok })}
              />
              <Confirmar
                gatilho={p.aprovar}
                classe="btn-primary btn-md"
                titulo={`${p.aprovar}?`}
                descricao={`${p.titulo}. O agente faz isso assim que você confirmar.`}
                confirmar="Confirmar"
                comRecado
                aoConfirmar={(recado) => decidir(p.id, 'approve', recado)}
                aoTerminar={(r) =>
                  setAviso({ texto: r.ok ? 'Pedido aprovado. Veja o resultado em Atividade.' : r.erro, erro: !r.ok })
                }
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
