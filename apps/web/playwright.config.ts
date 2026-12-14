import { defineConfig, devices } from '@playwright/test';
import { loadTestEnv } from './e2e/support/env';

loadTestEnv();

const OWNER_STATE = 'e2e/.auth/owner.json';
// Para apontar os testes a um servidor que já está de pé em outra porta
// (ex.: E2E_BASE_URL=http://localhost:3200). Sem ela, o padrão de sempre.
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // O servidor de desenvolvimento compila cada tela na primeira visita; com
  // muitos testes em paralelo ele engasga e ações passam do tempo sem nada
  // estar quebrado.
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'html',
  // Em `next dev`, a primeira chamada de cada tela ou server action compila na
  // hora e pode levar vários segundos. Com os 5s/30s padrão, a primeira
  // execução numa máquina fria falhava sem nada estar quebrado.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [
    // Páginas públicas e telas do paciente: não precisam de conta no Clerk.
    {
      name: 'publico',
      // Só os da raiz: o e2e/crm/a11y.spec.ts precisa de login.
      testMatch: /e2e[\\/](a11y|paciente)\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
    // Semeia a clínica de teste e faz login uma vez; os projetos logados
    // reaproveitam a sessão salva.
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
    },
    {
      name: 'logado',
      testMatch: /(regressao|crm)\/.*\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: OWNER_STATE },
    },
  ],
  webServer: {
    // No GitHub o build já foi feito no passo anterior: testa o site como ele vai ao ar.
    command: process.env.CI ? 'pnpm start' : 'pnpm dev',
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    // O primeiro build do Turbopack numa máquina fria passa fácil do minuto.
    timeout: 180_000,
  },
});
