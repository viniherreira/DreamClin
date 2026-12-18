import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from 'lucide-react';
import { loadPlatformOverview } from '@/lib/platform-stats-server';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { SITUACAO_LABEL, SITUACOES } from '@/lib/platform-stats';
import { SAUDE_LABEL, SAUDES } from '@/lib/platform-health';
import {
  filterClinics,
  paginate,
  parseClinicQuery,
  POR_PAGINA,
  queryString,
  withHealth,
  type ClinicQuery,
  type Ordem,
} from '@/lib/platform-clinics';
import { PRODUCT_INFO, PRODUCTS, TIERS } from '@/lib/products';
import { Badge, brl, Card, dataBR, Dot, haQuanto, HealthBadge, PageHeader, PAGINA, Pagination, planoDe, SITUACAO_DOT, TIER_LABEL } from '../_ui';
import { ClinicFilters } from './_filtros';

export const metadata = { title: 'Clínicas' };

/**
 * Todas as clínicas, com busca, filtros, ordem por qualquer coluna, páginas e
 * o CSV do que estiver filtrado.
 */
export default async function ClinicasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // De novo aqui, e não só no layout (renderização parcial do Next).
  await requirePlatformAdmin();
  const now = new Date();
  const [{ clinics }, sp] = await Promise.all([loadPlatformOverview(now), searchParams]);
  const q = parseClinicQuery(sp);
  const todas = withHealth(clinics, now);
  // As abas de situação contam com os outros filtros aplicados, menos a própria situação.
  const semSituacao = filterClinics(todas, { ...q, situacao: null });
  const filtradas = q.situacao ? semSituacao.filter((c) => c.situacao === q.situacao) : semSituacao;
  const pagina = paginate(filtradas, q.pagina);
  const href = (muda: Partial<ClinicQuery>) => `/admin/clinicas${queryString(q, muda)}`;

  return (
    <div className={PAGINA}>
      <PageHeader
        title="Clínicas"
        crumbs={[{ href: '/admin', label: 'Painel' }]}
        description={`${clinics.length} clínicas no DreamClin`}
        actions={
          <a
            href={`/admin/clinicas/exportar${queryString(q, { pagina: 1 })}`}
            className="btn-outline btn-sm h-9"
            download
          >
            <Download className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            Exportar CSV
          </a>
        }
      />

      <Card>
        <div className="space-y-4 p-5 pb-4">
          <nav aria-label="Filtrar por situação" className="-mb-px flex gap-1 overflow-x-auto border-b border-border">
            <Aba href={href({ situacao: null })} ativo={!q.situacao} label="Todas" n={semSituacao.length} />
            {SITUACOES.filter((sit) => semSituacao.some((c) => c.situacao === sit) || q.situacao === sit).map((sit) => (
              <Aba
                key={sit}
                href={href({ situacao: sit })}
                ativo={q.situacao === sit}
                label={SITUACAO_LABEL[sit]}
                n={semSituacao.filter((c) => c.situacao === sit).length}
                dot={SITUACAO_DOT[sit]}
              />
            ))}
          </nav>
          <Suspense>
            <ClinicFilters
              produtos={PRODUCTS.map((p) => ({ value: p, label: PRODUCT_INFO[p].name }))}
              tamanhos={TIERS.map((t) => ({ value: t, label: TIER_LABEL[t] }))}
              saudes={SAUDES.map((k) => ({ value: k, label: SAUDE_LABEL[k] }))}
            />
          </Suspense>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1160px] text-sm">
            <thead className="border-y border-border bg-surface-alt/50 text-left">
              <tr>
                <Th q={q} ordem="nome" href={href} className="pl-5">Clínica</Th>
                <Th q={q} ordem="situacao" href={href}>Situação</Th>
                <Th q={q} ordem="saude" href={href}>Saúde</Th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-xs font-normal text-muted-foreground">Plano</th>
                <Th q={q} ordem="mensalidade" href={href} direita>Mensalidade</Th>
                <Th q={q} ordem="usuarios" href={href} direita>Usuários</Th>
                <Th q={q} ordem="pacientes" href={href} direita>Pacientes</Th>
                <Th q={q} ordem="consultas" href={href} direita>Consultas 30 dias</Th>
                <Th q={q} ordem="leads" href={href} direita>Leads</Th>
                <Th q={q} ordem="uso" href={href}>Último uso</Th>
                <Th q={q} ordem="criada" href={href} className="pr-5">Criada em</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pagina.rows.map((c) => (
                <tr key={c.id} className="align-top transition-colors hover:bg-surface-alt/60">
                  <td className="py-3 pl-5 pr-3">
                    <Link href={`/admin/clinicas/${c.id}`} className="whitespace-nowrap font-medium hover:underline">
                      {c.name}
                    </Link>
                    {(c.city || c.state) && (
                      <div className="whitespace-nowrap text-xs text-muted-foreground">{[c.city, c.state].filter(Boolean).join('/')}</div>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <Badge situacao={c.situacao} />
                    {c.daysLeft !== null && (c.situacao === 'teste' || c.situacao === 'em_aberto') && (
                      <div className="mt-0.5 pl-3.5 text-xs text-muted-foreground">
                        {c.daysLeft === 1 ? 'último dia' : `${c.daysLeft} dias`}
                      </div>
                    )}
                  </td>
                  <td className="min-w-[200px] px-3 py-3">
                    <HealthBadge health={c.health} motivo />
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    {planoDe(c)}
                    {c.whatsappConnected && <div className="text-xs text-muted-foreground">WhatsApp conectado</div>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.monthlyCents === null ? '-' : brl(c.monthlyCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.activeUsers}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.patients}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.appointments30d}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.leads}</td>
                  <td className="whitespace-nowrap px-3 py-3">{haQuanto(c.lastActivityAt, now)}</td>
                  <td className="whitespace-nowrap py-3 pl-3 pr-5 font-mono text-xs tabular-nums text-muted-foreground">
                    {dataBR.format(c.createdAt)}
                  </td>
                </tr>
              ))}
              {pagina.rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-5 py-14 text-center">
                    <p className="text-sm font-medium">Nenhuma clínica com esses filtros</p>
                    <Link href="/admin/clinicas" className="mt-1 inline-block text-sm text-primary hover:underline">
                      Limpar filtros
                    </Link>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          pagina={pagina.pagina}
          paginas={pagina.paginas}
          total={pagina.total}
          porPagina={POR_PAGINA}
          href={(p) => href({ pagina: p })}
        />
      </Card>
    </div>
  );
}

/** Cabeçalho que ordena: clicar de novo inverte a ordem. */
function Th({
  q,
  ordem,
  href,
  direita = false,
  className = '',
  children,
}: {
  q: ClinicQuery;
  ordem: Ordem;
  href: (m: Partial<ClinicQuery>) => string;
  direita?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const atual = q.ordem === ordem;
  // Texto começa de A a Z; número, do maior para o menor.
  const primeiro = ordem === 'nome' || ordem === 'situacao' ? 'asc' : 'desc';
  const dir = atual ? (q.dir === 'asc' ? 'desc' : 'asc') : primeiro;
  const Icone = !atual ? ArrowUpDown : q.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={atual ? (q.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={`whitespace-nowrap px-3 py-2.5 text-xs font-normal ${direita ? 'text-right' : ''} ${className}`}
    >
      <Link
        href={href({ ordem, dir })}
        scroll={false}
        className={`inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring ${
          atual ? 'text-foreground' : 'text-muted-foreground'
        }`}
      >
        {children}
        <Icone className={`h-3 w-3 ${atual ? '' : 'opacity-40'}`} strokeWidth={1.75} aria-hidden="true" />
      </Link>
    </th>
  );
}

function Aba({ href, ativo, label, n, dot }: { href: string; ativo: boolean; label: string; n: number; dot?: string }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={ativo ? 'page' : undefined}
      className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
        ativo ? 'border-primary text-heading' : 'border-transparent text-muted-foreground hover:text-foreground'
      }`}
    >
      {dot && <Dot className={dot} />}
      {label}
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{n}</span>
    </Link>
  );
}
