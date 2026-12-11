import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { assertLocalTestDatabase } from '@clinicaiq/db/src/test-db-guard';

/**
 * Roda antes de cada arquivo de teste: se o banco que os `*.db.test.ts` vão
 * usar não for local, para tudo aqui (ver `packages/db/src/test-db-guard.ts`).
 *
 * Os testes de banco leem o `.env.local` sozinhos quando não há DATABASE_URL no
 * ambiente; a trava confere esse mesmo arquivo, só lendo — sem carregar nada no
 * `process.env`, para os testes de unidade continuarem como estão.
 */
const envFile = resolve(__dirname, '.env.local');
const fromFile: Record<string, string | undefined> =
  !process.env.DATABASE_URL && existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};

assertLocalTestDatabase({
  DATABASE_URL: process.env.DATABASE_URL ?? fromFile.DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL ?? fromFile.DIRECT_URL,
});
