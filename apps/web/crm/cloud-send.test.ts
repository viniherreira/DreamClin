import { describe, expect, it } from 'vitest';
import { CLAIM_MS, dueSince, runLimited } from './cloud-send';

describe('fila da API oficial', () => {
  it('a reserva cobre subir a mídia e mandar', () => {
    expect(CLAIM_MS).toBeGreaterThanOrEqual(150_000);
  });

  it('o prazo de desistir conta da hora marcada ou da nova tentativa', () => {
    const at = new Date('2026-12-10T10:00:00Z');
    expect(dueSince(at, null)).toBe(at);
    const depois = new Date('2026-12-10T10:20:00Z');
    expect(dueSince(at, depois)).toBe(depois);
    expect(dueSince(depois, at)).toBe(depois);
  });

  it('várias clínicas ao mesmo tempo, poucas de cada uma', async () => {
    const itens = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2'].map((id) => ({ id, t: id[0] }));
    const agora = new Map<string, number>();
    let picoA = 0;
    let picoTotal = 0;
    const feitos: string[] = [];
    const n = await runLimited(itens, (x) => x.t, { total: 3, perKey: 2, deadline: Date.now() + 5000 }, async (x) => {
      agora.set(x.t, (agora.get(x.t) ?? 0) + 1);
      picoA = Math.max(picoA, agora.get('a') ?? 0);
      picoTotal = Math.max(picoTotal, [...agora.values()].reduce((s, v) => s + v, 0));
      await new Promise((r) => setTimeout(r, 5));
      agora.set(x.t, agora.get(x.t)! - 1);
      feitos.push(x.id);
    });
    expect(n).toBe(6);
    expect(feitos.sort()).toEqual(['a1', 'a2', 'a3', 'a4', 'b1', 'b2']);
    expect(picoA).toBeLessThanOrEqual(2);
    expect(picoTotal).toBeLessThanOrEqual(3);
  });

  it('prazo vencido: não pega mais nenhuma; uma que falha não para as outras', async () => {
    expect(await runLimited([1, 2], () => 'x', { total: 2, perKey: 1, deadline: Date.now() - 1 }, async () => undefined)).toBe(0);
    const ok: number[] = [];
    await runLimited([1, 2, 3], () => 'x', { total: 2, perKey: 1, deadline: Date.now() + 5000 }, async (i) => {
      if (i === 2) throw new Error('falhou');
      ok.push(i);
    });
    expect(ok).toEqual([1, 3]);
  });
});
