/**
 * Trava dos testes contra banco remoto.
 *
 * Os `*.db.test.ts`, o teste de isolamento e a semeadura do E2E criam e apagam
 * clínicas no banco de `DATABASE_URL`. Se o `.env.local` de alguém apontar para
 * o Supabase de produção, um `pnpm test` vira estrago. Por isso só passam
 * bancos locais: `localhost`, `127.0.0.1`, `[::1]` e `postgres` (o nome do
 * serviço no docker-compose / num job em contêiner do CI). Para um banco
 * remoto de teste de propósito, `ALLOW_REMOTE_TEST_DB=1`.
 *
 * Sem dependências: roda no setup do Vitest e no processo do Playwright.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', 'postgres']);
/** Plano B quando a URL não abre no `new URL` (senha com caractere estranho). */
const LOCAL_URL = /@(localhost|127\.0\.0\.1|\[::1\]|postgres)[:/]/;

/** O host da URL do banco é local? */
export function isLocalDatabaseUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return LOCAL_URL.test(url);
  }
}

/** Lança se alguma das URLs dadas aponta para fora da máquina (e o escape não está ligado). */
export function assertLocalTestDatabase(
  urls: Record<string, string | undefined>,
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.ALLOW_REMOTE_TEST_DB === '1') return;
  for (const [name, url] of Object.entries(urls)) {
    if (url && !isLocalDatabaseUrl(url)) {
      throw new Error(
        `${name} não aponta para um banco local (localhost, 127.0.0.1 ou o serviço "postgres" do CI). ` +
          'Os testes gravam e apagam dados: nunca rode contra produção. ' +
          'Se é mesmo um banco remoto só de teste, rode com ALLOW_REMOTE_TEST_DB=1.',
      );
    }
  }
}
