'use client';

import { useCallback, useTransition as useReactTransition } from 'react';
import { reportError } from '@/lib/observability';

/**
 * O useTransition das telas. Igual ao do React, com uma diferença: quando a
 * ação não chega a responder (internet caiu, o servidor quebrou, saiu versão
 * nova), o do React entrega o erro para a tela de erro, que troca a página
 * inteira e leva junto o que a pessoa digitou. Aqui a tela fica como está e
 * aparece um aviso (ActionFailureNotice, no layout raiz).
 *
 * Erro que a ação devolve ({ ok: false }) continua sendo de quem chamou. Quem
 * muda a tela antes da resposta precisa desfazer por conta própria.
 */
export function useTransition(): [boolean, (fn: () => unknown) => void] {
  const [pending, startReact] = useReactTransition();
  const start = useCallback((fn: () => unknown) => {
    startReact(async () => {
      try {
        await fn();
      } catch (err) {
        if (isNextNavigation(err)) throw err;
        announceActionFailure(err);
      }
    });
  }, [startReact]);
  return [pending, start];
}

export const ACTION_FAILURE_EVENT = 'dreamclin:acao-falhou';

export function announceActionFailure(err: unknown) {
  void reportError(err, { origemDoErro: 'acao-na-tela' });
  window.dispatchEvent(new CustomEvent(ACTION_FAILURE_EVENT, { detail: { newVersion: isOldVersion(err) } }));
}

/** redirect() e notFound() de uma ação chegam como erro, e são do Next. */
export function isNextNavigation(err: unknown): boolean {
  const digest = (err as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_');
}

/** A página aberta é de antes da última publicação: só recarregar resolve. */
export function isOldVersion(err: unknown): boolean {
  return err instanceof Error && /server action/i.test(err.message) && /not found|failed to find/i.test(err.message);
}
