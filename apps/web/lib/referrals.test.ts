import { describe, expect, it } from 'vitest';
import { furthest, isReferralOrigin, isReferralToken, NO_FACTS, readRewardRule, referralReport, rewardProblem, rewardText, stageFrom, type ReportSource } from './referrals';

describe('etapa pelos fatos', () => {
  const de = (f: Partial<typeof NO_FACTS>) => stageFrom({ ...NO_FACTS, ...f });

  it('segue agenda, orçamento, tratamento e pagamento', () => {
    expect(de({})).toBe('RECEIVED');
    expect(de({ scheduled: true })).toBe('SCHEDULED');
    expect(de({ scheduled: true, attended: true })).toBe('SCHEDULED');
    expect(de({ scheduled: true, attended: true, approved: true })).toBe('APPROVED');
    expect(de({ scheduled: true, attended: true, approved: true, treated: true })).toBe('TREATMENT');
    expect(de({ scheduled: true, attended: true, approved: true, paid: true })).toBe('TREATMENT');
    expect(de({ scheduled: true, attended: true, approved: true, treated: true, paid: true })).toBe('CONFIRMED');
  });

  it('sem orçamento, vir e pagar já confirma; só pagar, não', () => {
    expect(de({ scheduled: true, attended: true, paid: true })).toBe('CONFIRMED');
    expect(de({ paid: true })).toBe('TREATMENT');
  });

  it('nunca volta', () => {
    expect(furthest('APPROVED', 'SCHEDULED')).toBe('APPROVED');
    expect(furthest('RECEIVED', 'TREATMENT')).toBe('TREATMENT');
    expect(furthest('REWARDED', 'CONFIRMED')).toBe('REWARDED');
  });
});

describe('recompensa', () => {
  const ok = { referrerIsPatient: true, wallet: true };

  it('crédito pede valor, paciente e financeiro completo', () => {
    const credito = { type: 'WALLET' as const, amountCents: 10_000, note: null };
    expect(rewardProblem(credito, ok)).toBeNull();
    expect(rewardProblem({ ...credito, amountCents: null }, ok)).toMatch(/valor/);
    expect(rewardProblem(credito, { ...ok, referrerIsPatient: false })).toMatch(/não é paciente/);
    expect(rewardProblem(credito, { ...ok, wallet: false })).toMatch(/financeiro completo/);
  });

  it('brinde e outro dizem o que foi; valor estranho e tipo estranho não passam', () => {
    expect(rewardProblem({ type: 'GIFT', amountCents: null, note: ' ' }, ok)).toMatch(/brinde/);
    expect(rewardProblem({ type: 'GIFT', amountCents: null, note: 'Kit de higiene' }, ok)).toBeNull();
    expect(rewardProblem({ type: 'DISCOUNT', amountCents: -1, note: null }, ok)).toMatch(/valor/);
    expect(rewardProblem({ type: 'DISCOUNT', amountCents: 10.5, note: null }, ok)).toMatch(/valor/);
    expect(rewardProblem({ type: 'PIX' as never, amountCents: null, note: null }, ok)).toMatch(/tipo/);
  });

  it('lê a recompensa padrão e ignora o que estiver estragado', () => {
    expect(readRewardRule({ referral: { type: 'WALLET', amountCents: 10_000, note: '' } })).toEqual({ type: 'WALLET', amountCents: 10_000, note: null });
    expect(readRewardRule({ referral: { type: 'WALLET', amountCents: 'muito' } })).toEqual({ type: 'WALLET', amountCents: null, note: null });
    for (const s of [null, {}, { referral: {} }, { referral: { type: 'X' } }]) expect(readRewardRule(s)).toBeNull();
  });

  it('descreve em uma linha', () => {
    expect(rewardText({ type: 'WALLET', amountCents: 10_000, note: null }).replace(/\s/g, ' ')).toBe('Crédito na carteira, R$ 100,00');
    expect(rewardText({ type: 'GIFT', amountCents: null, note: 'Kit' })).toBe('Brinde (Kit)');
    expect(rewardText({ type: 'OTHER', amountCents: null, note: 'Limpeza grátis' })).toBe('Limpeza grátis');
  });
});

it('reconhece a origem de indicação pelo nome que a clínica deu', () => {
  for (const n of ['Indicação', 'indicacao de amigo', 'Indicado por paciente', 'Amigo indicou? Indicações']) expect(isReferralOrigin(n)).toBe(true);
  for (const n of ['Instagram', 'Indicador', '', null]) expect(isReferralOrigin(n)).toBe(false);
});

it('só aceita a chave no formato certo', () => {
  expect(isReferralToken('a'.repeat(43))).toBe(true);
  for (const t of ['a'.repeat(42), `${'a'.repeat(42)}/`, null, ['a'.repeat(43)]]) expect(isReferralToken(t)).toBe(false);
});

describe('relatório', () => {
  const r = (extra: Partial<ReportSource>): ReportSource => ({ referrerId: 'ana', referrer: 'Ana', day: '2026-12-10', stage: 'RECEIVED', approved: false, approvedCents: 0, receivedCents: 0, toThank: true, ...extra });

  it('conta o período, a conversão e quem mais indica', () => {
    const d = referralReport(
      [
        r({}),
        r({ stage: 'CONFIRMED', approved: true, approvedCents: 200_000, receivedCents: 50_000, toThank: false }),
        r({ referrerId: null, referrer: 'Padaria  do Zé', stage: 'APPROVED', approved: true, approvedCents: 30_000 }),
        r({ referrerId: null, referrer: 'padaria do zé' }),
        r({ referrerId: 'bia', referrer: 'Bia', stage: 'REWARDED' }),
        r({ day: '2026-11-30' }),
        r({ day: '2027-01-01' }),
      ],
      '2026-12-01',
      '2026-12-31',
    );
    expect(d).toMatchObject({ total: 5, approved: 2, conversion: 0.4, approvedCents: 230_000, receivedCents: 50_000 });
    expect(d.byStage).toEqual({ RECEIVED: 2, SCHEDULED: 0, APPROVED: 1, TREATMENT: 0, CONFIRMED: 1, REWARDED: 1 });
    expect(d.ranking.map((x) => [x.referrer, x.total, x.toThank])).toEqual([['Ana', 2, 1], ['Padaria  do Zé', 2, 2], ['Bia', 1, 1]]);
  });

  it('sem indicação, a conversão fica vazia em vez de zero', () => {
    expect(referralReport([], '2026-12-01', '2026-12-31')).toMatchObject({ total: 0, conversion: null, ranking: [] });
  });
});
