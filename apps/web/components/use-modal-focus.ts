'use client';

import { useEffect, useRef } from 'react';

const FOCAVEIS =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Teclado das janelas feitas à mão (as do Radix já fazem isto sozinhas): o foco
 * entra na janela, o Tab não sai dela, o Esc fecha, a página de trás não rola e,
 * ao fechar, o foco volta para quem abriu. Devolve o ref da caixa da janela.
 */
export function useModalFocus<T extends HTMLElement = HTMLDivElement>(open: boolean, onClose: () => void) {
  const caixaRef = useRef<T>(null);
  // Num ref: quem chama costuma passar uma função nova a cada desenho, e refazer
  // o efeito por isso roubaria o foco de quem está digitando.
  const fechar = useRef(onClose);
  useEffect(() => {
    fechar.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const caixa = caixaRef.current;
    if (!caixa) return;
    const abriuCom = document.activeElement as HTMLElement | null;
    // Um campo com autoFocus já pegou o foco: fica com ele. Prefira marcar o
    // campo com data-autofocus: aí o foco também volta para quem abriu.
    const jaDentro = caixa.contains(abriuCom);
    caixa.tabIndex = -1;
    caixa.style.outline = 'none';
    if (!jaDentro) (caixa.querySelector<HTMLElement>('[data-autofocus]') ?? caixa).focus({ preventScroll: true });

    function tecla(e: KeyboardEvent) {
      // Uma lista aberta dentro da janela (Select do Radix) já tratou a tecla.
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        fechar.current();
        return;
      }
      if (e.key !== 'Tab' || !caixa) return;
      const itens = [...caixa.querySelectorAll<HTMLElement>(FOCAVEIS)].filter((x) => x.getClientRects().length > 0);
      if (itens.length === 0) {
        e.preventDefault();
        return;
      }
      const ativo = document.activeElement;
      const primeiro = itens[0];
      const ultimo = itens[itens.length - 1];
      if (!caixa.contains(ativo)) {
        e.preventDefault();
        primeiro.focus();
      } else if (e.shiftKey && (ativo === primeiro || ativo === caixa)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && ativo === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    }

    const rolagem = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      document.body.style.overflow = rolagem;
      if (!jaDentro && abriuCom?.isConnected) abriuCom.focus({ preventScroll: true });
    };
  }, [open]);

  return caixaRef;
}
