import { describe, expect, it } from 'vitest';
import { bookingNeed, cleanDebtBlock, debtBadge, DEFAULT_DEBT_BLOCK, hasDebtRules, ONLINE_BLOCK_MESSAGE, pendenciesOf, stopsOnline, strongestLevel } from './debt-block';
import { cleanFinanceSettings } from './settings';

const fatos = { overdueDays: 0, overdueCents: 0, openCents: 0, unsigned: [] as string[] };

describe('pendências ao agendar', () => {
  it('nasce tudo desligado e lixo vira desligado', () => {
    expect(cleanDebtBlock(undefined)).toEqual(DEFAULT_DEBT_BLOCK);
    expect(cleanDebtBlock({ overdueLevel: 'TUDO', overdueDays: -5, documentTemplateIds: ['a', 'a', 3], balanceCents: 'x' })).toEqual({ ...DEFAULT_DEBT_BLOCK, overdueDays: 0, documentTemplateIds: ['a'] });
    expect(hasDebtRules(DEFAULT_DEBT_BLOCK)).toBe(false);
    // Documento sem nenhum modelo escolhido não é regra.
    expect(hasDebtRules({ ...DEFAULT_DEBT_BLOCK, documentLevel: 'BLOCK' })).toBe(false);
    expect(cleanFinanceSettings({ debtBlock: { overdueLevel: 'WARN', overdueDays: 10 } }).debtBlock).toMatchObject({ overdueLevel: 'WARN', overdueDays: 10 });
  });

  it('"há mais de N dias" e "acima de" não contam o próprio limite', () => {
    const r = { ...DEFAULT_DEBT_BLOCK, overdueLevel: 'WARN' as const, overdueDays: 30, balanceLevel: 'BLOCK' as const, balanceCents: 50_000 };
    expect(pendenciesOf(r, { ...fatos, overdueDays: 30, overdueCents: 100, openCents: 50_000 })).toEqual([]);
    expect(pendenciesOf(r, { ...fatos, overdueDays: 31, overdueCents: 100, openCents: 50_001 }).map((p) => [p.kind, p.level])).toEqual([['OVERDUE', 'WARN'], ['BALANCE', 'BLOCK']]);
  });

  it('regra desligada não gera pendência', () => {
    expect(pendenciesOf(DEFAULT_DEBT_BLOCK, { overdueDays: 400, overdueCents: 1, openCents: 9_999_999, unsigned: ['Contrato'] })).toEqual([]);
  });

  it('vale a regra mais dura, e dono ou administrador só confirma o que os outros pedem', () => {
    expect(strongestLevel([])).toBe('OFF');
    expect(strongestLevel([{ level: 'WARN' }, { level: 'BLOCK' }, { level: 'RELEASE' }])).toBe('BLOCK');
    expect(bookingNeed('OFF', 'RECEPTIONIST')).toBe('NOTHING');
    expect(bookingNeed('WARN', 'RECEPTIONIST')).toBe('CONFIRM');
    expect(bookingNeed('RELEASE', 'RECEPTIONIST')).toBe('RELEASE');
    expect(bookingNeed('RELEASE', 'OWNER')).toBe('CONFIRM');
    expect(bookingNeed('BLOCK', 'OWNER')).toBe('BLOCKED');
  });

  it('online para em "pedir liberação" e "bloquear", sem dizer o motivo', () => {
    expect((['OFF', 'WARN', 'RELEASE', 'BLOCK'] as const).map(stopsOnline)).toEqual([false, false, true, true]);
    expect(ONLINE_BLOCK_MESSAGE).not.toMatch(/d[ée]bito|venc|dev|pend|pag|assin/i);
  });

  it('selo', () => {
    expect(debtBadge({ overdueDays: 0, openCents: 0 })).toEqual({ tone: 'green', label: 'Em dia' });
    expect(debtBadge({ overdueDays: 0, openCents: 5 })).toEqual({ tone: 'amber', label: 'Com saldo devedor' });
    expect(debtBadge({ overdueDays: 1, openCents: 5 }).label).toBe('Vencido há 1 dia');
    expect(debtBadge({ overdueDays: 12, openCents: 5 }).label).toBe('Vencido há 12 dias');
  });
});
