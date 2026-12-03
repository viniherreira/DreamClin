import { describe, expect, it } from 'vitest';
import { complimentaryNote, trialExtension, type TrialSnapshot } from './platform-admin-actions';

const NOW = new Date('2026-12-02T15:00:00.000Z');
const dias = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const teste = (over: Partial<TrialSnapshot> = {}): TrialSnapshot => ({
  status: 'TRIALING',
  trialEndsAt: dias(3),
  complimentary: false,
  asaasSubscriptionId: null,
  ...over,
});

describe('trialExtension', () => {
  it('teste em curso: soma ao fim atual', () => {
    expect(trialExtension(teste(), 7, NOW)).toEqual({ ok: true, trialEndsAt: dias(10) });
  });

  it('teste já acabou: conta de hoje', () => {
    expect(trialExtension(teste({ status: 'SUSPENDED', trialEndsAt: dias(-5) }), 14, NOW)).toEqual({
      ok: true,
      trialEndsAt: dias(14),
    });
  });

  it('recusa quem já assinou, cortesia, cancelada e prazo fora da lista', () => {
    expect(trialExtension(teste({ asaasSubscriptionId: 'sub_1' }), 7, NOW).ok).toBe(false);
    expect(trialExtension(teste({ complimentary: true }), 7, NOW).ok).toBe(false);
    expect(trialExtension(teste({ status: 'CANCELLED' }), 7, NOW).ok).toBe(false);
    expect(trialExtension(teste(), 5, NOW).ok).toBe(false);
  });
});

describe('complimentaryNote', () => {
  it('limpa espaços e exige um motivo', () => {
    expect(complimentaryNote('  clínica  parceira ')).toEqual({ ok: true, note: 'clínica parceira' });
    expect(complimentaryNote('  ').ok).toBe(false);
    expect(complimentaryNote(undefined).ok).toBe(false);
    expect(complimentaryNote('x'.repeat(301)).ok).toBe(false);
  });
});
