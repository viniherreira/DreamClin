import Link from 'next/link';
import { loadPlatformOverview } from '@/lib/platform-stats-server';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { RISK_DAYS, SITUACAO_LABEL, SITUACOES, type Situacao } from '@/lib/platform-stats';
import { PRODUCT_INFO, PRODUCTS, TIERS } from '@/lib/products';
import {
  Badge,
  brl,
  Card,
  dataBR,
  dataLonga,
  Dot,
  Funil,
  GrowthChart,
  haQuanto,
  Kpi,
  LeadStat,
  pct,
  planoDe,
  Section,
  SITUACAO_DOT,
  TH,
  TIER_LABEL,
} from './_ui';

export const metadata = { title: 'Visão geral' };

type Atencao = { key: string; tenantId: string; name: string; dot: string; motivo: string; meta: string };

/**
 * Visão geral do DreamClin: quantas clínicas, em que situação, quanto entra
 * por mês e quem está usando de verdade. Só leitura.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // De novo aqui, e não só no layout: numa navegação o Next pode renderizar só
  // esta página, sem passar pelo layout (renderização parcial).
  await requirePlatformAdmin();
  const now = new Date();
  const [{ clinics, summary: s, billing: b }, sp] = await Promise.all([loadPlatformOverview(now), searchParams]);
  const filtro = (SITUACOES as readonly string[]).includes(String(sp.situacao)) ? (sp.situacao as Situacao) : null;
  const lista = filtro ? clinics.filter((c) => c.situacao === filtro) : clinics;
  const pagantes = s.bySituacao.pagante + s.bySituacao.em_aberto;

  // Quem pede uma conversa hoje: fatura vencida, teste acabando e quem sumiu.
  const atencao: Atencao[] = [
    ...b.overdue.map((c) => ({
      key: `fatura-${c.id}`,
      tenantId: c.tenantId,
      name: c.clinicName,
      dot: 'bg-destructive',
      motivo: c.daysLate === 1 ? 'Fatura vencida há 1 dia' : `Fatura vencida há ${c.daysLate} dias`,
      meta: brl(c.amountCents),
    })),
    ...s.trialsEndingSoon.map((c) => ({
      key: `teste-${c.id}`,
      tenantId: c.id,
      name: c.name,
      dot: 'bg-warning',
      motivo: c.daysLeft === 1 ? 'Último dia de teste' : `Teste acaba em ${c.daysLeft} dias`,
      meta: `usou ${haQuanto(c.lastActivityAt, now)}`,
    })),
    ...s.atRisk.map((c) => ({
      key: `risco-${c.id}`,
      tenantId: c.id,
      name: c.name,
      dot: 'border-[1.5px] border-muted-foreground bg-transparent',
      motivo: `${SITUACAO_LABEL[c.situacao]}, sem uso há ${RISK_DAYS}+ dias`,
      meta: c.lastActivityAt ? `desde ${dataBR.format(c.lastActivityAt)}` : 'nunca usou',
    })),
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-6 py-8 lg:px-8">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-medium tracking-tight text-heading">Visão geral</h1>
        <p className="text-sm text-muted-foreground">{dataLonga.format(now)}</p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
        <div className="sm:col-span-2 lg:col-span-4">
          <LeadStat
            label="Receita mensal estimada"
            value={brl(s.mrrCents)}
            hint={pagantes ? `${brl(s.mrrCents / pagantes)} em média por clínica pagante` : 'Nenhuma clínica pagante ainda'}
          />
        </div>
        <div className="lg:col-span-2">
          <Kpi label="Clínicas" value={String(s.total)} hint={`+${s.new30d} nos últimos 30 dias`} />
        </div>
        <div className="lg:col-span-2">
          <Kpi
            label="Pagantes"
            value={String(pagantes)}
            hint={s.bySituacao.em_aberto ? `${s.bySituacao.em_aberto} com fatura em aberto` : 'Todas em dia'}
          />
        </div>
        <div className="lg:col-span-2">
          <Kpi label="Em teste" value={String(s.bySituacao.teste)} hint={`${s.trialsEndingSoon.length} acabam em 7 dias`} />
        </div>
        <div className="lg:col-span-2">
          <Kpi label="Ativas na semana" value={String(s.active7d)} hint={`${pct(s.active7d, s.total)} das clínicas`} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Clínicas no DreamClin" meta="ao fim de cada mês" className="lg:col-span-2">
          <GrowthChart meses={s.createdByMonth} total={s.total} />
        </Section>

        <Section title="Precisa de atenção" meta={atencao.length || undefined}>
          {atencao.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma fatura vencida, nenhum teste acabando e todas as clínicas usaram o sistema nas últimas duas semanas.
            </p>
          ) : (
            <ul className="-mx-2 max-h-[22rem] overflow-y-auto">
              {atencao.map((a) => (
                <li key={a.key}>
                  <Link
                    href={`/admin/clinicas/${a.tenantId}`}
                    className="flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="mt-1.5">
                      <Dot className={a.dot} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{a.name}</span>
                      <span className="block text-xs text-muted-foreground">{a.motivo}</span>
                    </span>
                    <span className="whitespace-nowrap pt-0.5 font-mono text-xs tabular-nums text-muted-foreground">{a.meta}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Section title="Ativação" meta="todas as clínicas" className="lg:col-span-2">
          <Funil
            passos={[
              { label: 'Criaram a conta', n: s.activation.created },
              { label: 'Cadastraram um profissional', n: s.activation.withProfessional },
              { label: 'Marcaram uma consulta', n: s.activation.withAppointment },
              { label: 'Conectaram o WhatsApp', n: s.activation.withWhatsapp },
              { label: 'Assinaram', n: s.activation.subscribed },
            ]}
          />
          <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{pct(s.activation.trialsConverted, s.activation.trialsEnded)}</span> dos
            testes encerrados viraram assinatura ({s.activation.trialsConverted} de {s.activation.trialsEnded}, sem cortesias)
          </p>
        </Section>

        <Section title="Receita" meta="por mês" className="lg:col-span-3">
          <table className="w-full text-sm">
            <thead className="text-left">
              <tr>
                <th scope="col" className={TH}>Produto e tamanho</th>
                <th scope="col" className={`${TH} text-right`}>Clínicas</th>
                <th scope="col" className={`${TH} text-right`}>Por mês</th>
                <th scope="col" className={`${TH} w-[30%] pl-4`}>
                  <span className="sr-only">Parte da receita</span>
                </th>
              </tr>
            </thead>
            {[
              {
                grupo: 'Produto',
                linhas: PRODUCTS.map((p) => ({ k: p, nome: PRODUCT_INFO[p].name, ...s.mrrByProduct[p] })),
              },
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
            Pagantes e faturas em aberto, pelo último valor enviado ao Asaas ou, sem ele, pelo preço de tabela. Descontos combinados à
            parte não entram.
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
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Card>
        <section id="clinicas" aria-labelledby="clinicas-titulo">
          <div className="p-5 pb-4">
            <h2 id="clinicas-titulo" className="text-base font-medium text-heading">
              Clínicas
              <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">{lista.length}</span>
            </h2>
            <nav aria-label="Filtrar por situação" className="mt-4 flex flex-wrap gap-2">
              <FiltroLink href="/admin#clinicas" ativo={!filtro} label="Todas" n={s.total} />
              {SITUACOES.filter((sit) => s.bySituacao[sit] > 0 || filtro === sit).map((sit) => (
                <FiltroLink
                  key={sit}
                  href={filtro === sit ? '/admin#clinicas' : `/admin?situacao=${sit}#clinicas`}
                  ativo={filtro === sit}
                  label={SITUACAO_LABEL[sit]}
                  n={s.bySituacao[sit]}
                  dot={SITUACAO_DOT[sit]}
                />
              ))}
            </nav>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-y border-border text-left">
                <tr>
                  <th scope="col" className={`${TH} px-5 pt-2`}>Clínica</th>
                  <th scope="col" className={`${TH} px-3 pt-2`}>Situação</th>
                  <th scope="col" className={`${TH} px-3 pt-2`}>Plano</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Mensalidade</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Usuários</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Pacientes</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Consultas 30 dias</th>
                  <th scope="col" className={`${TH} px-3 pt-2 text-right`}>Leads</th>
                  <th scope="col" className={`${TH} px-3 pt-2`}>WhatsApp</th>
                  <th scope="col" className={`${TH} px-5 pt-2`}>Último uso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lista.map((c) => (
                  <tr key={c.id} className="align-top transition-colors hover:bg-surface-alt/60">
                    <td className="px-5 py-3">
                      <Link href={`/admin/clinicas/${c.id}`} className="whitespace-nowrap font-medium hover:underline">
                        {c.name}
                      </Link>
                      <div className="whitespace-nowrap text-xs text-muted-foreground">
                        {[[c.city, c.state].filter(Boolean).join('/'), `desde ${dataBR.format(c.createdAt)}`].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge situacao={c.situacao} />
                      {c.daysLeft !== null && (c.situacao === 'teste' || c.situacao === 'em_aberto') && (
                        <div className="mt-0.5 pl-3.5 text-xs text-muted-foreground">
                          {c.daysLeft === 1 ? 'último dia' : `${c.daysLeft} dias`}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">{planoDe(c)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.monthlyCents === null ? '—' : brl(c.monthlyCents)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.activeUsers}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.patients}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.appointments30d}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.leads}</td>
                    <td className="px-3 py-3">{c.whatsappConnected ? 'Sim' : <span className="text-muted-foreground">—</span>}</td>
                    <td className="whitespace-nowrap px-5 py-3">{haQuanto(c.lastActivityAt, now)}</td>
                  </tr>
                ))}
                {lista.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-5 py-10 text-center text-muted-foreground">
                      Nenhuma clínica nesta situação
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </Card>
    </div>
  );
}

function FiltroLink({ href, ativo, label, n, dot }: { href: string; ativo: boolean; label: string; n: number; dot?: string }) {
  return (
    <Link
      href={href}
      aria-current={ativo ? 'true' : undefined}
      className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
        ativo
          ? 'border-border-strong bg-surface-alt text-foreground'
          : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground'
      }`}
    >
      {dot && <Dot className={dot} />}
      {label}
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{n}</span>
    </Link>
  );
}
