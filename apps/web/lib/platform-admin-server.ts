import 'server-only';

import { currentUser } from '@clerk/nextjs/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { isPlatformAdmin, parseAdminEmails } from './platform-admin';

/**
 * A pessoa logada é admin do DreamClin? Só os e-mails que o Clerk já
 * verificou contam: um e-mail digitado e nunca confirmado não abre o painel.
 */
export const currentIsPlatformAdmin = cache(async (): Promise<boolean> => {
  const admins = parseAdminEmails(process.env.PLATFORM_ADMIN_EMAILS);
  if (admins.size === 0) return false;
  const user = await currentUser().catch(() => null);
  if (!user) return false;
  const verificados = user.emailAddresses
    .filter((e) => e.verification?.status === 'verified')
    .map((e) => e.emailAddress);
  return isPlatformAdmin(verificados, admins);
});

/**
 * O e-mail verificado que deu acesso ao painel, ou null. As ações do painel o
 * gravam no registro de auditoria da clínica, como "quem fez".
 */
export const currentPlatformAdminEmail = cache(async (): Promise<string | null> => {
  const admins = parseAdminEmails(process.env.PLATFORM_ADMIN_EMAILS);
  if (admins.size === 0) return null;
  const user = await currentUser().catch(() => null);
  const email = user?.emailAddresses.find(
    (e) => e.verification?.status === 'verified' && admins.has(e.emailAddress.trim().toLowerCase()),
  );
  return email ? email.emailAddress.trim().toLowerCase() : null;
});

/**
 * Para a moldura do sistema, que roda em toda página: compara primeiro o e-mail
 * já lido do banco, sem custo, e só quem bate com a lista paga a consulta ao
 * Clerk que confirma o e-mail verificado.
 */
export async function isPlatformAdminEmail(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  if (!isPlatformAdmin([email], parseAdminEmails(process.env.PLATFORM_ADMIN_EMAILS))) return false;
  return currentIsPlatformAdmin();
}

/**
 * Barra o painel para quem não é admin. Responde 404, e não "sem acesso": para
 * uma clínica, essa página simplesmente não existe.
 */
export async function requirePlatformAdmin(): Promise<void> {
  if (!(await currentIsPlatformAdmin())) notFound();
}
