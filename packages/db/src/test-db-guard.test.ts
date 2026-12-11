import { describe, expect, it } from 'vitest';
import { assertLocalTestDatabase, isLocalDatabaseUrl } from './test-db-guard';

describe('trava contra banco remoto nos testes', () => {
  it.each([
    'postgresql://postgres:postgres@localhost:5432/clinicaiq_dev?schema=public',
    'postgresql://u:p@127.0.0.1/clinicaiq_test',
    'postgresql://u:p@[::1]:5432/db',
    'postgresql://postgres:postgres@postgres:5432/clinicaiq_test',
    'postgresql://u:p%40x@LOCALHOST:5432/db',
  ])('aceita %s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(true);
  });

  it.each([
    'postgresql://postgres.abc:senha@aws-0-sa-east-1.pooler.supabase.com:6543/postgres',
    'postgresql://u:p@db.abcdef.supabase.co:5432/postgres',
    'postgresql://u:p@localhost.evil.com:5432/db',
    'postgresql://u:p@10.0.0.5:5432/db',
  ])('recusa %s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(false);
  });

  it('lança para banco remoto, a menos que ALLOW_REMOTE_TEST_DB=1', () => {
    const remoto = { DATABASE_URL: 'postgresql://u:p@db.abcdef.supabase.co:5432/postgres' };
    expect(() => assertLocalTestDatabase(remoto, {})).toThrow(/DATABASE_URL não aponta para um banco local/);
    expect(() => assertLocalTestDatabase(remoto, { ALLOW_REMOTE_TEST_DB: '1' })).not.toThrow();
    expect(() => assertLocalTestDatabase({ DATABASE_URL: undefined, DIRECT_URL: 'postgresql://u:p@localhost/db' }, {})).not.toThrow();
  });
});
