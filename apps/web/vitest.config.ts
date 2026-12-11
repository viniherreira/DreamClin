import { defineConfig } from 'vitest/config';
import { existsSync } from 'fs';
import path from 'path';

/**
 * Os `*.db.test.ts` gravam no banco já no corpo do `describe`, e o Vitest roda
 * esse corpo mesmo quando o `describe` está pulado. Sem banco (CI, máquina sem
 * `.env.local`), ficam de fora aqui, em vez de quebrar a suíte.
 */
const hasDb = Boolean(process.env.DATABASE_URL) || existsSync(path.resolve(__dirname, '.env.local'));

export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['**/e2e/**', '**/node_modules/**', ...(hasDb ? [] : ['**/*.db.test.ts'])],
    // Trava: banco que não é local (produção, por engano) para a suíte antes de gravar.
    setupFiles: ['./vitest.setup.ts'],
    // Os testes de banco fazem muitas idas ao Postgres: 5 s (o padrão) estoura
    // em máquina lenta ou no CI e deixa o PR vermelho sem erro de verdade.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
