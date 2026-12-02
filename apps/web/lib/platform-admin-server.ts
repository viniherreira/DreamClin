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
 * Barra o painel para quem não é admin. Responde 404, e não "sem acesso": para
 * uma clínica, essa página simplesmente não existe.
 */
export async function requirePlatformAdmin(): Promise<void> {
  if (!(await currentIsPlatformAdmin())) notFound();
}
