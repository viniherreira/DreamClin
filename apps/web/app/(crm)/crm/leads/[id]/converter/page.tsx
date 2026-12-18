import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { requireCrm } from '@/crm/guard';
import { decryptPhone } from '@/crm/phone';
import { PatientForm } from '@/app/(app)/pacientes/_components/patient-form';
import { PatientFormFull } from '@/app/(app)/pacientes/_components/patient-form-full';
import { patientFormContext } from '@/app/(app)/pacientes/patient-extra';
import { isReferralOrigin } from '@/lib/referrals';
import { pacienteAgendaEnabled } from '@/lib/feature-flags';
import { linkAfterCreateAction, type ConvertIntent } from '../actions';

export const metadata = { title: 'Converter em paciente' };

/**
 * Cadastro de paciente a partir de um lead: o formulário de sempre, já com
 * nome, telefone e e-mail. O aceite da LGPD continua sendo pedido ali — é
 * agora que a pessoa vira paciente. Depois de salvar, o lead fica ligado à
 * ficha e, se veio de "Agendar avaliação", a agenda abre com ela escolhida.
 */
export default async function ConverterPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ depois?: string }>;
}) {
  const ctx = await requireCrm('crm');
  const { id } = await params;
  // Só com o CRM não há cadastro de paciente: o negócio fica no funil.
  if (!ctx.agenda) redirect(`/crm/leads/${id}`);
  const intent: ConvertIntent = (await searchParams).depois === 'agendar' ? 'agendar' : 'ficha';

  const lead = await ctx.db.lead.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, email: true, phoneEncrypted: true, patientId: true, referral: { select: { cancelledAt: true, referrerName: true, referrer: { select: { id: true, name: true, controlNumber: true } } } } },
  });
  if (!lead) notFound();
  const completo = (await pacienteAgendaEnabled(ctx.tenantId)) ? await patientFormContext(ctx.tenantId) : null;
  // Chegou pelo link de indicação: quem indicou já vem preenchido.
  const indicacao = lead.referral && !lead.referral.cancelledAt ? lead.referral : null;
  const quemIndicou = indicacao
    ? { referredByPatient: indicacao.referrer, referredBy: indicacao.referrerName ?? undefined, originId: completo?.origins.find((o) => isReferralOrigin(o.name))?.id }
    : {};
  const inicial = { name: lead.name, phone: decryptPhone(lead.phoneEncrypted, ctx.tenantId), email: lead.email ?? undefined };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <Link href={`/crm/leads/${lead.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Voltar ao lead
      </Link>
      <h1 className="mt-3 text-xl font-semibold tracking-tight">Converter em paciente</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {intent === 'agendar'
          ? 'Complete o cadastro. Ao salvar, a agenda abre com o paciente já escolhido.'
          : 'Complete o cadastro. Ao salvar, o lead fica ligado à ficha do paciente.'}
      </p>
      <div className="mt-6">
        {completo ? (
          <PatientFormFull
            patient={{ ...inicial, ...quemIndicou }}
            origins={completo.origins}
            fields={completo.fields}
            required={completo.required}
            insurers={completo.insurers}
            afterCreate={linkAfterCreateAction.bind(null, lead.id, intent)}
          />
        ) : (
          <PatientForm patient={inicial} afterCreate={linkAfterCreateAction.bind(null, lead.id, intent)} />
        )}
      </div>
    </div>
  );
}
