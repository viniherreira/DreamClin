import { describe, expect, it } from 'vitest';
import { singleFlight } from './single-flight';

/** Uma leitura que o teste termina quando quiser. */
function leituras() {
  const abertas: (() => void)[] = [];
  let iniciadas = 0;
  const run = () =>
    new Promise<void>((resolve) => {
      iniciadas++;
      abertas.push(resolve);
    });
  return { run, terminar: (i: number) => abertas[i]!(), iniciadas: () => iniciadas };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('uma leitura por vez', () => {
  it('pedidos no meio de uma leitura não disparam outra: roda mais uma vez ao terminar', async () => {
    const l = leituras();
    const ler = singleFlight(l.run, 15_000);
    void ler();
    void ler();
    void ler();
    expect(l.iniciadas()).toBe(1);
    l.terminar(0);
    await tick();
    expect(l.iniciadas()).toBe(2);
    l.terminar(1);
    await tick();
    // Ninguém pediu de novo: para por aí.
    expect(l.iniciadas()).toBe(2);
  });

  it('leitura que nunca volta é dada como perdida e a próxima passa por cima', async () => {
    let agora = 1_000;
    const l = leituras();
    const ler = singleFlight(l.run, 15_000, () => agora);
    void ler();
    agora += 14_999;
    void ler();
    expect(l.iniciadas()).toBe(1);
    agora += 1;
    void ler();
    expect(l.iniciadas()).toBe(2);
  });

  it('a perdida que volta tarde não libera a vez da que veio depois', async () => {
    let agora = 0;
    const l = leituras();
    const ler = singleFlight(l.run, 15_000, () => agora);
    void ler();
    agora = 20_000;
    void ler();
    l.terminar(0);
    await tick();
    // A segunda ainda está no caminho: um pedido novo espera por ela.
    void ler();
    expect(l.iniciadas()).toBe(2);
    l.terminar(1);
    await tick();
    expect(l.iniciadas()).toBe(3);
  });

  it('leitura que falha libera a vez', async () => {
    let falhar = true;
    let iniciadas = 0;
    const ler = singleFlight(async () => {
      iniciadas++;
      if (falhar) throw new Error('sem internet');
    }, 15_000);
    await expect(ler()).rejects.toThrow('sem internet');
    falhar = false;
    await ler();
    expect(iniciadas).toBe(2);
  });
});
