'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ScanFace } from 'lucide-react';
import { INTEREST_AREAS } from '@/lib/aesthetic';

/**
 * Escolher as regiões de um item (testa, glabela, abdômen). Cada região é um
 * botão liga/desliga e o texto do item sai pronto. Esc ou clicar fora fecha.
 */
export function RegionPicker({ value, onChange, itemName }: { value: string[]; onChange: (regions: string[]) => void; itemName: string }) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (!caixa.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) setAberto(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setAberto(false);
      botao.current?.focus();
    };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  const tem = new Set(value);
  return (
    <div className="relative">
      <button
        ref={botao}
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-controls={`${id}-regioes`}
        className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${value.length ? 'border-primary/60 bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:bg-surface-alt'}`}
      >
        <ScanFace className="h-3.5 w-3.5" aria-hidden="true" />
        {value.length ? `${value.length} ${value.length === 1 ? 'região' : 'regiões'}` : 'Regiões'}
        <span className="sr-only"> de {itemName || 'item'}</span>
      </button>
      {aberto && (
        <div
          id={`${id}-regioes`}
          ref={caixa}
          role="dialog"
          aria-label={`Regiões de ${itemName || 'item'}`}
          className="absolute right-0 z-30 mt-1 w-[min(86vw,380px)] rounded-xl border border-border bg-surface p-3 shadow-xl"
        >
          <div className="flex flex-wrap gap-1.5">
            {INTEREST_AREAS.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={tem.has(r)}
                onClick={() => onChange(tem.has(r) ? value.filter((x) => x !== r) : [...value, r])}
                className="rounded-full border border-border px-2.5 py-1 text-xs transition-colors hover:bg-surface-alt aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                {r}
              </button>
            ))}
          </div>
          <div className="mt-3 flex justify-between border-t border-border pt-2">
            <button type="button" onClick={() => onChange([])} disabled={!value.length} className="btn-ghost btn-sm">
              Limpar
            </button>
            <button
              type="button"
              onClick={() => {
                setAberto(false);
                botao.current?.focus();
              }}
              className="btn-primary btn-sm"
            >
              Pronto
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
