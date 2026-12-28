'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, CornerDownLeft, Search, X } from 'lucide-react';
import { useModalFocus } from '@/components/use-modal-focus';
import { ADMIN_SECOES } from './_nav';

/**
 * A busca do painel, com Ctrl+K: acha uma clínica pelo nome ou pela cidade e
 * leva às seções. A lista de clínicas já vem do servidor (só nome e cidade), e
 * a busca roda aqui mesmo, sem ir ao banco a cada letra.
 */

type Clinica = { id: string; name: string; place: string };
type Item = { key: string; href: string; titulo: string; detalhe?: string; tipo: 'secao' | 'clinica' };

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function AdminPalette({ clinics }: { clinics: Clinica[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const router = useRouter();
  const caixaRef = useModalFocus(open, () => setOpen(false));
  const listId = useId();

  const abrir = useCallback(() => {
    setQ('');
    setSel(0);
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        abrir();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [abrir]);

  const itens = useMemo<Item[]>(() => {
    const termo = sem(q.trim());
    const secoes: Item[] = ADMIN_SECOES.filter((s) => !termo || sem(s.label).includes(termo)).map((s) => ({
      key: s.href,
      href: s.href,
      titulo: s.label,
      tipo: 'secao',
    }));
    const achadas: Item[] = (termo ? clinics.filter((c) => sem(`${c.name} ${c.place}`).includes(termo)) : [])
      .slice(0, 8)
      .map((c) => ({ key: c.id, href: `/admin/clinicas/${c.id}`, titulo: c.name, detalhe: c.place, tipo: 'clinica' }));
    return [...achadas, ...secoes];
  }, [q, clinics]);

  const ir = (it: Item) => {
    setOpen(false);
    router.push(it.href);
  };

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        className="hidden h-9 w-80 items-center gap-2 rounded-lg border border-border bg-surface-alt/60 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring md:flex"
      >
        <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        <span className="flex-1 text-left">Buscar clínica ou seção</span>
        <kbd className="rounded border border-border bg-surface px-1.5 font-mono text-[11px]">Ctrl K</kbd>
      </button>
      <button
        type="button"
        onClick={abrir}
        aria-label="Buscar clínica"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-alt hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
      >
        <Search className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
      </button>

      {open && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]">
          <div className="absolute inset-0 bg-overlay" onMouseDown={() => setOpen(false)} aria-hidden="true" />
          <div
            ref={caixaRef}
            role="dialog"
            aria-modal="true"
            aria-label="Buscar no painel"
            className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <input
                data-autofocus
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSel((s) => Math.min(s + 1, Math.max(itens.length - 1, 0)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSel((s) => Math.max(s - 1, 0));
                  } else if (e.key === 'Enter' && itens[sel]) {
                    e.preventDefault();
                    ir(itens[sel]);
                  }
                }}
                placeholder="Nome da clínica ou cidade"
                aria-label="Buscar clínica ou seção"
                role="combobox"
                aria-expanded={itens.length > 0}
                aria-controls={listId}
                aria-activedescendant={itens[sel] ? `${listId}-${itens[sel].key}` : undefined}
                className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fechar"
                className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <ul id={listId} role="listbox" aria-label="Resultados" className="max-h-80 overflow-y-auto p-2">
              {q.trim() && !itens.some((i) => i.tipo === 'clinica') && (
                <li className="px-3 py-3 text-sm text-muted-foreground">Nenhuma clínica com esse nome</li>
              )}
              {itens.map((it, i) => {
                const Icone = it.tipo === 'clinica' ? Building2 : ADMIN_SECOES.find((s) => s.href === it.href)?.icon ?? Building2;
                const primeiroDoGrupo = i === 0 || itens[i - 1].tipo !== it.tipo;
                return (
                  <li key={it.key} role="presentation">
                    {primeiroDoGrupo && (
                      <p className="px-3 pb-1 pt-2 text-xs text-muted-foreground" aria-hidden="true">
                        {it.tipo === 'clinica' ? 'Clínicas' : 'Ir para'}
                      </p>
                    )}
                    <div
                      id={`${listId}-${it.key}`}
                      role="option"
                      aria-selected={i === sel}
                      onMouseEnter={() => setSel(i)}
                      onClick={() => ir(it)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') ir(it);
                      }}
                      tabIndex={-1}
                      className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${i === sel ? 'bg-surface-alt text-foreground' : ''}`}
                    >
                      <Icone className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{it.titulo}</span>
                      {it.detalhe && <span className="truncate text-xs text-muted-foreground">{it.detalhe}</span>}
                      {i === sel && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {clinics.length} clínicas · setas para escolher, Enter para abrir, Esc para fechar
            </p>
          </div>
        </div>
      )}
    </>
  );
}
