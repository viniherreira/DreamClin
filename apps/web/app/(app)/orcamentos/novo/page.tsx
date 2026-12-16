import { clinicToday } from '@/lib/tz';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { listQuoteProcedures, listQuoteProfessionals, defaultValidUntil, getQuotePatient, planQuoteItems, treatmentPlanQuoteItems } from '../actions';
import { QuoteBuilder } from '../_components/quote-builder';
import { currentAccess } from '@/lib/guard';
import { hasAestheticTools } from '@/lib/aesthetic-server';

export const metadata = { title: 'Novo orçamento' };

export default async function NovoOrcamentoPage({
  searchParams,
}: {
  searchParams: Promise<{ patientId?: string; plano?: string; planoId?: string }>;
}) {
  const sp = await searchParams;
  const acesso = await currentAccess();
  const [procedures, professionals, validUntil, patient, plano] = await Promise.all([
    listQuoteProcedures(),
    listQuoteProfessionals(),
    defaultValidUntil(),
    sp.patientId ? getQuotePatient(sp.patientId) : Promise.resolve(null),
    // Vindo do odontograma: o plano de tratamento já entra como itens.
    sp.patientId && sp.planoId
      ? treatmentPlanQuoteItems(sp.patientId, sp.planoId)
      : sp.patientId && sp.plano === '1'
        ? planQuoteItems(sp.patientId)
        : Promise.resolve([]),
  ]);

  return (
    <div className="mx-auto max-w-6xl p-6 lg:p-8">
      <header className="mb-6">
        <Link href="/orcamentos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring rounded">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Orçamentos
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Novo orçamento</h1>
        {patient && (
          <p className="mt-1 text-sm text-muted-foreground">
            Para{' '}
            <Link href={`/pacientes/${patient.id}`} className="font-medium text-foreground hover:text-primary hover:underline">
              {patient.name}
            </Link>
            {plano.length > 0 && ` · ${plano.length} ${plano.length === 1 ? 'item' : 'itens'} do plano de tratamento`}
          </p>
        )}
      </header>
      <QuoteBuilder
        mode="create"
        procedures={procedures}
        professionals={professionals}
        defaultValidUntil={validUntil}
        today={clinicToday()}
        initialPatient={patient ?? undefined}
        initialItems={plano.length ? plano : undefined}
        sellsPackages={acesso ? await hasAestheticTools(acesso.tenantId) : false}
      />
    </div>
  );
}
