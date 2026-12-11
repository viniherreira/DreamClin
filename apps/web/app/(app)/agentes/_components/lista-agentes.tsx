'use client';

import { Bot, Check, ExternalLink, Hand, Minus, Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { mudarAgente } from '../actions';
import { Confirmar } from './confirmar';

export interface Agente {
  id: string;
  nome: string;
  ativo: boolean;
  sozinho: string[];
  aprovacao: string[];
  naoPode: string[];
}

function Grupo({ titulo, itens, icone: Icone }: { titulo: string; itens: string[]; icone: typeof Check }) {
  if (itens.length === 0) return null;
  return (
    <div>
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icone className="h-3.5 w-3.5" aria-hidden="true" /> {titulo}
      </h3>
      <ul className="mt-1.5 space-y-1 text-sm">
        {itens.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function ListaAgentes({ agentes }: { agentes: Agente[] }) {
  const [aviso, setAviso] = useState('');

  return (
    <div className="space-y-3">
      <p role="status" className={aviso ? 'rounded-lg border border-border bg-surface px-4 py-2.5 text-sm' : 'sr-only'}>
        {aviso}
      </p>

      {agentes.length === 0 && (
        <div className="rounded-xl border border-border bg-surface px-5 py-10 text-center">
          <p className="font-medium">Nenhum agente ligado à clínica</p>
          <p className="mt-1 text-sm text-muted-foreground">Crie o primeiro no riaflo.</p>
        </div>
      )}

      <ul className="space-y-3">
        {agentes.map((a) => (
          <li key={a.id} className="rounded-xl border border-border bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Bot className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate font-semibold">{a.nome}</h2>
                  <p className="text-xs text-muted-foreground">{a.ativo ? 'Ativo' : 'Pausado: não faz nada até ser reativado'}</p>
                </div>
              </div>
              <Confirmar
                gatilho={
                  a.ativo ? (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" /> Pausar
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" /> Reativar
                    </>
                  )
                }
                classe="btn-outline btn-md"
                titulo={a.ativo ? `Pausar ${a.nome}?` : `Reativar ${a.nome}?`}
                descricao={
                  a.ativo
                    ? 'Ele para de consultar e de mudar a agenda na hora, até alguém reativar.'
                    : 'Ele volta a agir com as mesmas permissões.'
                }
                confirmar={a.ativo ? 'Pausar agente' : 'Reativar agente'}
                aoConfirmar={() => mudarAgente(a.id, a.ativo ? 'disabled' : 'active')}
                aoTerminar={(r) => setAviso(r.ok ? `${a.nome}: ${a.ativo ? 'pausado' : 'reativado'}.` : r.erro)}
              />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <Grupo titulo="Faz sozinho" itens={a.sozinho} icone={Check} />
              <Grupo titulo="Pede sua aprovação" itens={a.aprovacao} icone={Hand} />
              <Grupo titulo="Não pode" itens={a.naoPode} icone={Minus} />
            </div>
          </li>
        ))}
      </ul>

      <form action="/api/flow/open" method="post" target="_blank">
        <button type="submit" className="btn-outline btn-md">
          Ajustar regras e criar agentes no riaflo
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">(abre em outra aba)</span>
        </button>
      </form>
    </div>
  );
}
