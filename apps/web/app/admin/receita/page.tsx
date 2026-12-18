import Link from 'next/link';
import { loadPlatformOverview, loadRevenueRaw } from '@/lib/platform-stats-server';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { buildRevenue } from '@/lib/platform-revenue';
import { PRODUCT_INFO, PRODUCTS, TIERS } from '@/lib/products';
import { BarChart, brl, Card, dataBR, Kpi, LeadStat, PageHeader, PAGINA, pct, Section, TH, TIER_LABEL } from '../_ui';

export const metadata = { title: 'Receita' };

const MESES = 12;

const brlCurto = (cents: number) =>
  cents >= 1_000_000
    ? `R$ ${(cents / 100_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
    : brl(cents);

/**
 * A receita do DreamClin: o que entra por mês de forma recorrente, o que entrou
 * de fato em cada mês, quem assinou, quem cancelou e o que está em atraso.
 */
export default async function ReceitaPage() {
  // De novo aqui, e não só no layout (renderização parcial do Next).
  await requirePlatformAdmin();
  const now = new Date();
  const [{ clinics, summary: s, billing: b }, raw] = await Promise.all([loadPlatformOverview(now), loadRevenueRaw(now, MESES)]);
  const pagantes = s.bySituacao.pagante + s.bySituacao.em_aberto;
  const r = buildRevenue(raw, clinics, pagantes, MESES, now);
  const mesAtual = r.meses[r.meses.length - 1];
  const mesPassado = r.meses[r.meses.length - 2];
  const variacao =
    mesPassado && mesPassado.recebidoCents
      ? Math.round(((mesAtual.recebidoCents - mesPassado.recebidoCents) / mesPassado.recebidoCents) * 100)
      : null;

  return (
    <div className={PAGINA}>
      <PageHeader
        title="Receita"
        crumbs={[{ href: '/admin', label: 'Painel' }]}
        description="Valores do Asaas, em reais, no fuso de Brasília"
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
        <div className="sm:col-span-2 lg:col-span-4">
          <LeadStat
            label="Receita recorrente por mês"
            value={brl(s.mrrCents)}
            hint={`${pagantes} clínicas pagantes, com as faturas em aberto`}
          />
        </div>
        <div className="lg:col-span-2">
          <Kpi label="Ticket médio" value={pagantes ? brl(s.mrrCents / pagantes) : '-'} hint="por clínica pagante, por mês" />
        </div>
        <div className="lg:col-span-2">
          <Kpi
            label="Recebido no mês"
            value={brl(mesAtual.recebidoCents)}
            hint={variacao === null ? `${mesAtual.faturas} faturas pagas` : `${variacao >= 0 ? '+' : ''}${variacao}% vs mês passado`}
          />
        </div>
        <div className="lg:col-span-2">
          <Kpi
            label="Cancelamento 30 dias"
            value={r.taxaCancelamento30d === null ? '-' : `${(r.taxaCancelamento30d * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
            hint={raw.canceladas30d === 1 ? '1 assinatura cancelada' : `${raw.canceladas30d} assinaturas canceladas`}
          />
        </div>
        <div className="lg:col-span-2">
          <Kpi
            label="Conversão do teste"
            value={pct(s.activation.trialsConverted, s.activation.trialsEnded)}
            hint={`${s.activation.trialsConverted} de ${s.activation.trialsEnded} testes encerrados`}
          />
        </div>
      </div>

      <Section title="Recebido por mês" meta={`${brl(r.recebidoTotalCents)} em ${MESES} meses`}>
        <BarChart
          dados={r.meses.map((m) => ({ key: m.month, label: m.label, valor: m.recebidoCents }))}
          formato={brlCurto}
          altura="h-64"
        />
        <p className="mt-4 text-xs text-muted-foreground">
          Faturas pagas, pela data do pagamento. O plano é pago por período (3, 6 ou 12 meses de uma vez), então um mês com muitas
          renovações sobe sem que a receita recorrente mude.
        </p>
      </Section>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="overflow-hidden lg:col-span-3">
          <div className="p-5 pb-3">
            <h2 className="text-base font-medium text-heading">Mês a mês</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-y border-border bg-surface-alt/50 text-left">
                <tr>
                  <th scope="col" className={`${TH} px-5 pt-2`}>Mês</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Recebido</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Novas assinaturas</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Cancelamentos</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Clínicas criadas</th>
                  <th scope="col" className={`${TH} px-5 pt-2 text-right`}>Já assinaram</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...r.meses].reverse().map((m) => (
                  <tr key={m.month} className="tabular-nums">
                    <td className="px-5 py-2">{m.label}</td>
                    <td className="px-3 py-2 text-right">{brl(m.recebidoCents)}</td>
                    <td className="px-3 py-2 text-right">{m.novas || '-'}</td>
                    <td className="px-3 py-2 text-right">{m.canceladas || '-'}</td>
                    <td className="px-3 py-2 text-right">{m.criadas || '-'}</td>
                    <td className="px-5 py-2 text-right text-muted-foreground">{m.criadas ? pct(m.convertidas, m.criadas) : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border-strong font-medium tabular-nums">
                <tr>
                  <td className="px-5 py-2.5">{MESES} meses</td>
                  <td className="px-3 py-2.5 text-right">{brl(r.recebidoTotalCents)}</td>
                  <td className="px-3 py-2.5 text-right">{r.novasTotal}</td>
                  <td className="px-3 py-2.5 text-right">{r.canceladasTotal}</td>
                  <td className="px-3 py-2.5 text-right">{r.meses.reduce((t, m) => t + m.criadas, 0)}</td>
                  <td className="px-5 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>

        <Section title="Receita recorrente" meta="por mês" className="lg:col-span-2">
          <table className="w-full text-sm">
            <thead className="text-left">
              <tr>
                <th scope="col" className={TH}>Produto e tamanho</th>
                <th scope="col" className={`${TH} text-right`}>Clínicas</th>
                <th scope="col" className={`${TH} text-right`}>Por mês</th>
                <th scope="col" className={`${TH} w-[25%] pl-4`}>
                  <span className="sr-only">Parte da receita</span>
                </th>
              </tr>
            </thead>
            {[
              { grupo: 'Produto', linhas: PRODUCTS.map((p) => ({ k: p, nome: PRODUCT_INFO[p].name, ...s.mrrByProduct[p] })) },
              { grupo: 'Tamanho', linhas: TIERS.map((t) => ({ k: t, nome: TIER_LABEL[t], ...s.mrrByTier[t] })) },
            ].map(({ grupo, linhas }) => (
              <tbody key={grupo} className="border-t border-border">
                <tr>
                  <th scope="rowgroup" colSpan={4} className="pb-1 pt-3 text-left text-xs font-normal text-muted-foreground">
                    {grupo}
                  </th>
                </tr>
                {linhas.map((l) => (
                  <tr key={l.k}>
                    <td className="py-1.5">{l.nome}</td>
                    <td className="py-1.5 text-right tabular-nums">{l.clinics}</td>
                    <td className="py-1.5 text-right tabular-nums">{brl(l.cents)}</td>
                    <td className="py-1.5 pl-4" aria-hidden="true">
                      <span className="block h-1.5 overflow-hidden rounded-full bg-surface-alt">
                        <span
                          className="block h-full rounded-full bg-border-strong"
                          style={{ width: `${s.mrrCents ? (l.cents / s.mrrCents) * 100 : 0}%` }}
                        />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <p className="mt-4 text-xs text-muted-foreground">
            Pagantes e faturas em aberto, pelo último valor enviado ao Asaas ou, sem ele, pelo preço de tabela. Planos de 3, 6 ou 12
            meses entram divididos pelos meses do período.
          </p>
        </Section>
      </div>

      <Section title="Cobrança neste mês">
        <dl className="grid gap-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border">
          <div className="sm:pr-6">
            <dt className="text-sm text-muted-foreground">Recebido</dt>
            <dd className="mt-1 text-xl font-medium tabular-nums text-heading">{brl(b.receivedThisMonthCents)}</dd>
            <dd className="text-xs text-muted-foreground">
              {b.receivedThisMonthCount === 1 ? '1 fatura paga' : `${b.receivedThisMonthCount} faturas pagas`}
            </dd>
          </div>
          <div className="sm:px-6">
            <dt className="text-sm text-muted-foreground">Em atraso</dt>
            <dd className={`mt-1 text-xl font-medium tabular-nums ${b.overdue.length ? 'text-destructive' : 'text-heading'}`}>
              {brl(b.overdueCents)}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {b.overdue.length === 1 ? '1 fatura vencida' : `${b.overdue.length} faturas vencidas`}
            </dd>
          </div>
          <div className="sm:pl-6">
            <dt className="text-sm text-muted-foreground">Cancelamentos</dt>
            <dd className="mt-1 text-xl font-medium tabular-nums text-heading">{b.cancelledThisMonth.length}</dd>
            {b.cancelledThisMonth.length > 0 && (
              <dd className="text-xs text-muted-foreground">{b.cancelledThisMonth.map((c) => c.clinicName).join(', ')}</dd>
            )}
          </div>
        </dl>
        {b.overdue.length > 0 && (
          <div className="mt-6 overflow-x-auto border-t border-border pt-4">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left">
                <tr>
                  <th scope="col" className={TH}>Clínica</th>
                  <th scope="col" className={TH}>Venceu em</th>
                  <th scope="col" className={`${TH} text-right`}>Atraso</th>
                  <th scope="col" className={`${TH} text-right`}>Valor</th>
                  <th scope="col" className={`${TH} text-right`}>Fatura</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {b.overdue.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2">
                      <Link href={`/admin/clinicas/${c.tenantId}`} className="font-medium hover:underline">
                        {c.clinicName}
                      </Link>
                    </td>
                    <td className="py-2 tabular-nums">{dataBR.format(c.dueDate)}</td>
                    <td className="py-2 text-right tabular-nums">{c.daysLate === 1 ? '1 dia' : `${c.daysLate} dias`}</td>
                    <td className="py-2 text-right tabular-nums">{brl(c.amountCents)}</td>
                    <td className="py-2 text-right">
                      {c.invoiceUrl ? (
                        <a href={c.invoiceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          Abrir no Asaas
                        </a>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
