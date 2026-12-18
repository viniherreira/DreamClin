'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/**
 * A barra de busca e filtros da lista de clínicas. Tudo vai para a URL, então
 * o filtro sobrevive a um F5, vale para o CSV e pode ser mandado por link.
 */

type Opcao = { value: string; label: string };

const TODOS = '__todos';

export function ClinicFilters({
  produtos,
  tamanhos,
  saudes,
}: {
  produtos: Opcao[];
  tamanhos: Opcao[];
  saudes: Opcao[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const ultimo = useRef(params.get('q') ?? '');

  const ir = (muda: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(muda)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    // Filtro novo volta para a primeira página.
    p.delete('pagina');
    const s = p.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    const termo = q.trim();
    if (termo === ultimo.current) return;
    const t = setTimeout(() => {
      ultimo.current = termo;
      ir({ q: termo || null });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const filtro = (chave: string, rotulo: string, opcoes: Opcao[]) => {
    const atual = params.get(chave) ?? TODOS;
    return (
      <div className="w-full sm:w-44">
      <Select value={atual} onValueChange={(v) => ir({ [chave]: v === TODOS ? null : v })}>
        <SelectTrigger aria-label={rotulo} className="h-9 bg-surface">
          <SelectValue>{atual === TODOS ? rotulo : `${rotulo}: ${opcoes.find((o) => o.value === atual)?.label ?? atual}`}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TODOS}>{rotulo}: todos</SelectItem>
          {opcoes.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      </div>
    );
  };

  const temFiltro = ['q', 'produto', 'tamanho', 'saude', 'situacao'].some((k) => params.get(k));

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative flex min-w-56 flex-1 items-center sm:max-w-80">
        <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nome ou cidade"
          aria-label="Buscar clínica por nome ou cidade"
          className="h-9 w-full rounded-lg border border-border bg-surface pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        />
      </label>
      {filtro('produto', 'Produto', produtos)}
      {filtro('tamanho', 'Tamanho', tamanhos)}
      {filtro('saude', 'Saúde', saudes)}
      {temFiltro && (
        <button
          type="button"
          onClick={() => {
            setQ('');
            ultimo.current = '';
            ir({ q: null, produto: null, tamanho: null, saude: null, situacao: null });
          }}
          className="btn-ghost btn-sm h-9"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Limpar filtros
        </button>
      )}
    </div>
  );
}
