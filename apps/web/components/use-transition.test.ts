import { describe, expect, it } from 'vitest';
import { isNextNavigation, isOldVersion } from './use-transition';

describe('o que o aviso de falha deixa passar', () => {
  it('redirect e notFound continuam com o Next', () => {
    expect(isNextNavigation(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/crm;307;' }))).toBe(true);
    expect(isNextNavigation(Object.assign(new Error('x'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }))).toBe(true);
  });
  it('queda de internet e erro do servidor viram aviso', () => {
    expect(isNextNavigation(new TypeError('Failed to fetch'))).toBe(false);
    expect(isNextNavigation(Object.assign(new Error('x'), { digest: '123456' }))).toBe(false);
    expect(isNextNavigation(null)).toBe(false);
  });
  it('reconhece a página aberta de antes da publicação', () => {
    expect(isOldVersion(new Error('Failed to find Server Action "abc". This request might be from an older deployment.'))).toBe(true);
    expect(isOldVersion(new Error('Server Action "abc" was not found on the server.'))).toBe(true);
    expect(isOldVersion(new TypeError('Failed to fetch'))).toBe(false);
  });
});
