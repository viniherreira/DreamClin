import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { assertLocalTestDatabase } from './src/test-db-guard';

/** A mesma trava do app web: o teste de isolamento grava no banco do `.env` deste pacote. */
const envFile = resolve(__dirname, '.env');
const fromFile: Record<string, string | undefined> =
  !process.env.DATABASE_URL && existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};

assertLocalTestDatabase({
  DATABASE_URL: process.env.DATABASE_URL ?? fromFile.DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL ?? fromFile.DIRECT_URL,
});
