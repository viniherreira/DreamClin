import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getBookingInfo } from '@/app/agendar/[slug]/actions';
import { canWriteTenant, getTenantModules } from '@/lib/access';
import { linkOwner } from '@/lib/referrals-server';
import { Invite } from './invite';

export const metadata: Metadata = { title: 'Convite', robots: { index: false, follow: false } };

/**
 * O link de indicação de um paciente. Leva ao agendamento online; sem ele, a
 * pessoa deixa o contato (clínica com CRM) ou vê o telefone. Abrir não grava nada.
 */
export default async function ReferralLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const dono = await linkOwner(token);
  if (!dono) notFound();
  const agenda = await getBookingInfo(dono.slug);
  if (agenda && !agenda.paused) redirect(`/agendar/${dono.slug}?indicacao=${token}`);
  const contato = (await canWriteTenant(dono.tenantId)) && (await getTenantModules(dono.tenantId)).crm;
  return <Invite clinic={dono.clinic} address={dono.address} phone={dono.phone} firstName={dono.firstName} token={contato ? token : null} />;
}
