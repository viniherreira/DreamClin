import { describe, expect, it } from 'vitest';
import { addUse, EMPTY_USAGE, nextSessionDay, packageAlert, packageExpiry, packageFree, packageRemaining, packageState, packageTermsText, readAestheticRules, readPackageTerms, sessionPriceCents, validOn, type PackageUsage } from './packages';

const uso = (p: Partial<PackageUsage> = {}): PackageUsage => ({ ...EMPTY_USAGE, ...p });
const laser = { name: 'Laser, 10 sessões', sessions: 10, expiresOn: '2027-12-16', cancelled: false, intervalDays: null as number | null, last: '2026-12-01' };
const hoje = '2026-12-16';

describe('pacote de sessões', () => {
  it('atender gasta uma; faltar não gasta, a não ser que a regra mande; cancelar devolve', () => {
    expect(packageRemaining(10, addUse(EMPTY_USAGE, 'ATTENDED', 1, false))).toBe(9);
    expect(packageRemaining(10, addUse(EMPTY_USAGE, 'MISSED', 1, false))).toBe(10);
    expect(packageRemaining(10, addUse(EMPTY_USAGE, 'MISSED', 1, true))).toBe(9);
    expect(addUse(EMPTY_USAGE, 'CANCELLED', 1, true)).toEqual(EMPTY_USAGE);
  });

  it('marcada ocupa a sessão sem contar como feita', () => {
    const u = addUse(EMPTY_USAGE, 'CONFIRMED', 2, false);
    expect(packageRemaining(10, u)).toBe(10);
    expect(packageFree(10, u)).toBe(8);
  });

  it('a validade vale até o fim do dia', () => {
    expect(packageExpiry('2026-12-16', 12)).toBe('2027-12-16');
    expect(packageExpiry('2026-12-16', null)).toBeNull();
    expect(validOn('2026-12-16', '2026-12-16')).toBe(true);
    expect(validOn('2026-12-16', '2026-12-17')).toBe(false);
    expect(packageState({ ...laser, expiresOn: hoje }, uso(), hoje)).toBe('EXPIRING');
    expect(packageState({ ...laser, expiresOn: '2026-12-15' }, uso(), hoje)).toBe('EXPIRED');
    expect(packageState({ ...laser, expiresOn: '2026-12-15' }, uso({ attended: 10 }), hoje)).toBe('DONE');
  });

  it('o aviso do Retorno: vencendo, vencido com saldo e parado', () => {
    expect(packageAlert({ ...laser, expiresOn: '2026-12-30' }, uso({ attended: 7 }), hoje, 30)).toEqual({ kind: 'EXPIRING', text: 'Laser, 10 sessões vence em 30/12/2026 e ainda tem 3 sessões.' });
    expect(packageAlert({ ...laser, expiresOn: '2026-12-01' }, uso({ attended: 9 }), hoje, 30)).toMatchObject({ kind: 'EXPIRED', text: expect.stringContaining('1 sessão por fazer') });
    expect(packageAlert({ ...laser, expiresOn: '2026-01-01' }, uso(), hoje, 30)).toBeNull();
    expect(packageAlert({ ...laser, last: '2026-11-01' }, uso(), hoje, 30)?.kind).toBe('IDLE');
    // Intervalo do tratamento maior que a regra: ainda não está parado.
    expect(packageAlert({ ...laser, last: '2026-11-10', intervalDays: 45 }, uso(), hoje, 30)).toBeNull();
    // Com sessão marcada, o paciente está vindo.
    expect(packageAlert({ ...laser, last: '2026-01-01' }, uso({ scheduled: 1 }), hoje, 30)).toBeNull();
  });

  it('lê o que veio da tela e das configurações sem confiar', () => {
    expect(readPackageTerms({ packageSessions: '10', packageValidityMonths: '12', packageIntervalDays: '' })).toEqual({ sessions: 10, months: 12, intervalDays: null });
    expect(readPackageTerms({ packageSessions: 1 })).toBeNull();
    expect(readPackageTerms({ packageSessions: 999 })).toBeNull();
    expect(readAestheticRules({ aesthetic: { missConsumes: 'sim', idleDays: 2 } })).toEqual({ missConsumes: false, idleDays: 30 });
    expect(packageTermsText({ sessions: 10, months: 1, intervalDays: 30 })).toBe('10 sessões, validade de 1 mês, uma a cada 30 dias');
  });

  it('preço por sessão e próxima data sugerida', () => {
    expect(sessionPriceCents(100_00, 3)).toBe(3333);
    expect(nextSessionDay('2026-12-10', 30, hoje)).toBe('2027-01-09');
    expect(nextSessionDay('2026-01-10', 30, hoje)).toBe(hoje);
  });
});
