/**
 * Quem cuida do DreamClin (não de uma clínica).
 *
 * A lista mora na variável `PLATFORM_ADMIN_EMAILS` da Vercel, separada por
 * vírgula, e não no banco: assim ninguém vira admin por um `UPDATE` esquecido, e
 * tirar alguém é mudar a variável e publicar de novo.
 *
 * Só conta e-mail já verificado no Clerk — quem confere isso é
 * `platform-admin-server.ts`. Aqui fica a regra pura, testável sem Clerk.
 */

/**
 * Admin que também trabalha numa clínica escolhe, ao entrar, entre o painel e a
 * clínica. A escolha vale até fechar o navegador: este cookie guarda que ela
 * já foi feita, para a pergunta não voltar a cada página.
 */
export const ESPACO_COOKIE = 'dc_espaco';
export type Espaco = 'admin' | 'clinica';
export const parseEspaco = (v: unknown): Espaco | null => (v === 'admin' || v === 'clinica' ? v : null);

/** Lê a variável: minúsculas, sem espaços, sem vazios. */
export function parseAdminEmails(raw: string | undefined | null): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[,;\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes('@')),
  );
}

/** Algum dos e-mails verificados da pessoa está na lista? Lista vazia = ninguém. */
export function isPlatformAdmin(verifiedEmails: readonly string[], admins: ReadonlySet<string>): boolean {
  if (admins.size === 0) return false;
  return verifiedEmails.some((e) => admins.has(e.trim().toLowerCase()));
}
