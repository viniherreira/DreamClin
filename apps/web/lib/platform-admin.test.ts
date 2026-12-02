import { describe, expect, it } from 'vitest';
import { isPlatformAdmin, parseAdminEmails } from './platform-admin';

describe('parseAdminEmails', () => {
  it('separa por vírgula, ponto e vírgula ou espaço, em minúsculas', () => {
    expect([...parseAdminEmails(' Ana@X.com, bia@y.com;cai@z.com  dan@w.com ')]).toEqual([
      'ana@x.com',
      'bia@y.com',
      'cai@z.com',
      'dan@w.com',
    ]);
  });

  it('vazio ou ausente não tem ninguém', () => {
    expect(parseAdminEmails(undefined).size).toBe(0);
    expect(parseAdminEmails('').size).toBe(0);
    expect(parseAdminEmails(' , ;').size).toBe(0);
  });

  it('ignora o que não é e-mail', () => {
    expect([...parseAdminEmails('admin, ana@x.com')]).toEqual(['ana@x.com']);
  });
});

describe('isPlatformAdmin', () => {
  const admins = parseAdminEmails('ana@x.com');

  it('aceita o e-mail da lista, sem diferença de maiúsculas', () => {
    expect(isPlatformAdmin(['ANA@x.com'], admins)).toBe(true);
  });

  it('recusa quem não está na lista', () => {
    expect(isPlatformAdmin(['bia@x.com'], admins)).toBe(false);
    expect(isPlatformAdmin([], admins)).toBe(false);
  });

  it('lista vazia não deixa ninguém entrar', () => {
    expect(isPlatformAdmin(['ana@x.com'], new Set())).toBe(false);
  });
});
