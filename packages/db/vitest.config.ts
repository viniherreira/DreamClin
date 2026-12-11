import { defineConfig } from 'vitest/config';

/** Escopado ao src deste pacote, com a trava contra banco remoto (vitest.setup.ts). */
export default defineConfig({
  test: { root: __dirname, environment: 'node', include: ['src/**/*.test.ts'], setupFiles: ['./vitest.setup.ts'] },
});
