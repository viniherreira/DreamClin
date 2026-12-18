import { notFound } from 'next/navigation';
import { getTenantClient } from '@clinicaiq/db';
import { finContext } from '@/fin/guard';
import { aestheticToolsEnabled } from '@/lib/feature-flags';
import { requireCapability } from '@/lib/guard';
import { hasCapability } from '@/lib/access';
import { requireSegmentFeature } from '@/lib/segment-server';
import { clinicToday } from '@/lib/tz';
import { ProductsView } from './_components/products-view';
import { loadProducts } from './data';

export const metadata = { title: 'Produtos e lotes' };

/** Produtos aplicados em paciente, com lote, validade e quem recebeu. Só na clínica de estética. */
export default async function ProductsPage() {
  const { tenantId } = await requireCapability('pacientes');
  await requireSegmentFeature(tenantId, 'produtos_lotes');
  if (!(await aestheticToolsEnabled(tenantId))) notFound();
  const hoje = clinicToday();
  const podeVer = await hasCapability(tenantId, 'prontuario');
  const [products, fin] = await Promise.all([podeVer ? loadProducts(getTenantClient(tenantId), hoje) : [], finContext()]);
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6 lg:p-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Produtos e lotes</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">O que você aplica nos pacientes, com validade e saldo de cada lote. O mapa de aplicação dá a baixa sozinho.</p>
      </header>
      {podeVer ? (
        <ProductsView products={products} today={hoje} canPay={fin?.can('fin_pagar') ?? false} />
      ) : (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Esta tela mostra quem recebeu cada produto, e por isso segue o acesso ao prontuário. Peça a liberação ao dono da clínica.</p>
      )}
    </div>
  );
}
