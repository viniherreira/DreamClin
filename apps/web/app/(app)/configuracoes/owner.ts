import 'server-only';

import { cache } from 'react';
import { auth } from '@clerk/nextjs/server';
import { prisma } from '@clinicaiq/db';
import { redirect } from 'next/navigation';

/**
 * Em cache por requisição.
 *
 * A tela de configurações passou a montar seis abas de uma vez, e cada busca
 * chamava isto de novo — duas consultas cada, catorze só para descobrir de quem
 * é a clínica. `cache` do React resolve na primeira e devolve a mesma promessa
 * para as outras.
 */
const resolveOwner = cache(async () => {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const tenant = await prisma.tenant.findFirst({
    where: { users: { some: { clerkUserId: userId, active: true } } },
    select: { id: true },
  });
  if (!tenant) redirect('/onboarding');

  const user = await prisma.user.findFirst({
    where: { clerkUserId: userId, tenantId: tenant.id, active: true },
    select: { id: true, role: true },
  });

  if (!user) redirect('/sign-in');


  return { tenantId: tenant.id, userId: user.id, role: user.role };
});

export async function requireOwner() {
  return resolveOwner();
}
