'use client';

import { useId, useState } from 'react';
import { Info } from 'lucide-react';

/**
 * Dica: explica o número em uma frase. Abre com o mouse por cima, com o
 * teclado (Tab) e com um toque no "i" (toque de novo ou Esc fecha). O leitor
 * de tela lê a frase junto com o botão.
 *
 * `anchored`: a dica se alinha ao cartão em volta (que precisa ser `relative`), para não sair da tela.
 */
export function Hint({ text, label, anchored = false }: { text: string; label: string; anchored?: boolean }) {
  const id = useId();
  const [aberta, setAberta] = useState(false);
  return (
    <span className={`group/hint inline-flex ${anchored ? '' : 'relative'}`}>
      <button
        type="button"
        aria-label={`O que é ${label}?`}
        aria-describedby={id}
        aria-expanded={aberta}
        onClick={() => setAberta((v) => !v)}
        // Pelo teclado abre ao chegar; com o mouse, quem abre é o clique.
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && setAberta(true)}
        onBlur={() => setAberta(false)}
        onKeyDown={(e) => e.key === 'Escape' && setAberta(false)}
        className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute z-30 rounded-xl ${anchored ? 'inset-x-2 top-11' : 'right-0 top-full mt-1 w-56'} border border-border bg-popover px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-popover-foreground shadow-xl transition-opacity duration-150 group-hover/hint:opacity-100 ${aberta ? 'opacity-100' : 'opacity-0'}`}
      >
        {text}
      </span>
    </span>
  );
}
