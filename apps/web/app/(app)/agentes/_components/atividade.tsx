import { Ban, Check, Clock, X } from 'lucide-react';
import Link from 'next/link';
import type { Tom } from '@/flow/frases';

export interface Linha {
  id: string;
  hora: string;
  frase: string;
  agente: string;
  estado: string;
  tom: Tom;
}

// Estado nunca só por cor: ícone e texto junto.
const TONS: Record<Tom, { icone: typeof Check; classe: string }> = {
  ok: { icone: Check, classe: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' },
  espera: { icone: Clock, classe: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
  erro: { icone: X, classe: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200' },
  neutro: { icone: Ban, classe: 'bg-surface-alt text-muted-foreground' },
};

export function Atividade({ linhas, proxima }: { linhas: Linha[]; proxima: string | null }) {
  if (linhas.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface px-5 py-10 text-center">
        <p className="font-medium">Os agentes ainda não mudaram nada</p>
        <p className="mt-1 text-sm text-muted-foreground">Marcações, remarcações e cancelamentos feitos por eles aparecem aqui.</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <ol className="divide-y divide-border rounded-xl border border-border bg-surface">
        {linhas.map((l) => {
          const { icone: Icone, classe } = TONS[l.tom];
          return (
            <li key={l.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
              <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{l.hora}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{l.frase}</span>
                <span className="block text-xs text-muted-foreground">{l.agente}</span>
              </span>
              <span className={`inline-flex items-center gap-1 self-start rounded-full px-2.5 py-1 text-xs font-medium sm:self-auto ${classe}`}>
                <Icone className="h-3.5 w-3.5" aria-hidden="true" /> {l.estado}
              </span>
            </li>
          );
        })}
      </ol>
      {proxima && (
        <div className="text-center">
          <Link href={`/agentes?aba=atividade&depois=${proxima}`} className="btn-outline btn-md">
            Ver mais antigas
          </Link>
        </div>
      )}
    </div>
  );
}
