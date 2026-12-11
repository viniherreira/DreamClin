/**
 * Uma leitura por vez. Quem pede enquanto outra está no caminho não dispara
 * uma segunda: a leitura roda de novo assim que a primeira terminar.
 *
 * Se a que está no caminho não voltar em `lostAfterMs`, é dada como perdida e
 * a próxima passa por cima. Sem isso, um pedido que nunca responde deixaria a
 * tela parada para sempre, porque todas as leituras seguintes esperariam por ele.
 *
 * Puro: sem React e sem relógio próprio (o `now` entra de fora nos testes).
 */
export function singleFlight(run: () => Promise<void>, lostAfterMs: number, now: () => number = Date.now): () => Promise<void> {
  let voo: { at: number } | null = null;
  let deNovo = false;

  const go = async (): Promise<void> => {
    if (voo && now() - voo.at < lostAfterMs) {
      deNovo = true;
      return;
    }
    const meu = { at: now() };
    voo = meu;
    deNovo = false;
    try {
      await run();
    } finally {
      // Uma leitura dada como perdida que volta tarde não mexe na vez de quem veio depois.
      if (voo === meu) {
        voo = null;
        if (deNovo) {
          deNovo = false;
          void go();
        }
      }
    }
  };
  return go;
}
