import { notFound } from 'next/navigation';
import { getTenantClient } from '@clinicaiq/db';
import { finContext } from '@/fin/guard';
import { hasCapability } from '@/lib/access';
import { prostheticsEnabled } from '@/lib/feature-flags';
import { requireCapability } from '@/lib/guard';
import { requireSegmentFeature } from '@/lib/segment-server';
import { clinicToday } from '@/lib/tz';
import { ProstheticsView } from './_components/prosthetics-view';
import { boardOrders, orderOptions, orderPrefill } from './data';

export const metadata = { title: 'Próteses' };

interface PageProps {
  searchParams: Promise<{ novo?: string; paciente?: string; dentes?: string; trabalho?: string; item?: string; pedido?: string }>;
}

/** Pedidos de prótese ao laboratório: quadro por etapa e relatório. Só na clínica de odontologia. */
export default async function ProstheticsPage({ searchParams }: PageProps) {
  const { tenantId } = await requireCapability('pacientes');
  await requireSegmentFeature(tenantId, 'protese');
  if (!(await prostheticsEnabled(tenantId))) notFound();
  const podeVer = await hasCapability(tenantId, 'prontuario');
  if (!podeVer) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6 lg:p-8">
        <Cabecalho />
        <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">O pedido diz o que é feito em cada dente do paciente, e por isso segue o acesso ao prontuário. Peça a liberação ao dono da clínica.</p>
      </div>
    );
  }
  const q = await searchParams;
  const db = getTenantClient(tenantId);
  const hoje = clinicToday();
  const fin = await finContext();
  const verCusto = fin?.can('fin_ver') ?? false;
  const [orders, options, prefill] = await Promise.all([boardOrders(db, hoje, verCusto, q.pedido), orderOptions(db), q.novo === '1' ? orderPrefill(db, q) : null]);
  return (
    <div className="space-y-5 p-4 sm:p-6 lg:p-8">
      <Cabecalho />
      <ProstheticsView orders={orders} {...options} today={hoje} showCost={verCusto} canPay={fin?.can('fin_pagar') ?? false} prefill={prefill} openId={q.pedido && orders.some((o) => o.id === q.pedido) ? q.pedido : null} />
    </div>
  );
}

function Cabecalho() {
  return (
    <header>
      <h1 className="text-2xl font-semibold tracking-tight">Próteses</h1>
      <p className="mt-0.5 text-sm text-muted-foreground">Cada trabalho com o laboratório, do pedido até a instalação. O que passou do prazo fica em vermelho.</p>
    </header>
  );
}
