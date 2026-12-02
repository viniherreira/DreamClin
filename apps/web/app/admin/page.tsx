import Link from 'next/link';
import { loadPlatformOverview } from '@/lib/platform-stats-server';
import { SITUACAO_LABEL, SITUACOES, type ClinicView, type Situacao } from '@/lib/platform-stats';
import { PRODUCT_INFO, PRODUCTS, TIERS, type Tier } from '@/lib/products';

export const metadata = { title: 'Visão geral' };

const TIER_LABEL: Record<Tier, string> = { ESSENCIAL: 'Essencial', PROFISSIONAL: 'Profissional', CLINICA: 'Clínica' };

const SITUACAO_TONE: Record<Situacao, string> = {
  pagante: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  em_aberto: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  teste: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  teste_encerrado: 'bg-red-500/10 text-red-700 dark:text-red-400',
  suspensa: 'bg-red-500/10 text-red-700 dark:text-red-400',
  cancelada: 'bg-muted text-muted-foreground',
  cortesia: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  sem_plano: 'bg-muted text-muted-foreground',
};

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

const dataBR = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });

function haQuanto(d: Date | null, now: Date): string {
  if (!d) return 'nunca';
  const dias = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'ontem';
  if (dias < 30) return `há ${dias} dias`;
  return dataBR.format(d);
}

function planoDe(c: ClinicView): string {
  if (!c.product || !c.subscription) return '—';
  return `${PRODUCT_INFO[c.product].name} · ${TIER_LABEL[c.subscription.tier]}`;
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Section({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-border bg-surface p-5 shadow-card ${className}`}>
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Badge({ situacao }: { situacao: Situacao }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${SITUACAO_TONE[situacao]}`}>
      {SITUACAO_LABEL[situacao]}
    </span>
  );
}

/**
 * Visão geral do DreamClin: quantas clínicas, em que situação, quanto entra
 * por mês e quem está usando de verdade. Só leitura.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const now = new Date();
  const [{ clinics, summary: s }, sp] = await Promise.all([loadPlatformOverview(now), searchParams]);
  const filtro = (SITUACOES as readonly string[]).includes(String(sp.situacao)) ? (sp.situacao as Situacao) : null;
  const lista = filtro ? clinics.filter((c) => c.situacao === filtro) : clinics;
  const pagantes = s.bySituacao.pagante + s.bySituacao.em_aberto;
  const maxMes = Math.max(1, ...s.createdByMonth.map((m) => m.count));

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Visão geral do DreamClin</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Todas as clínicas, lidas agora ({dataBR.format(now)}). Só leitura: nada aqui muda dados das clínicas.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Clínicas criadas" value={String(s.total)} hint={`${s.new30d} nos últimos 30 dias`} />
        <Kpi label="Pagantes" value={String(pagantes)} hint={s.bySituacao.em_aberto ? `${s.bySituacao.em_aberto} com fatura em aberto` : 'Todas em dia'} />
        <Kpi label="Em teste grátis" value={String(s.bySituacao.teste)} hint={`${s.trialsEndingSoon.length} terminando em 7 dias`} />
        <Kpi label="Receita mensal (estimada)" value={brl(s.mrrCents)} hint={pagantes ? `Média de ${brl(s.mrrCents / pagantes)} por clínica` : undefined} />
        <Kpi label="Usaram nos últimos 7 dias" value={String(s.active7d)} hint={s.total ? `${Math.round((s.active7d / s.total) * 100)}% das clínicas` : undefined} />
      </div>

      <Section title="Clínicas por situação">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {SITUACOES.map((sit) => (
            <li key={sit}>
              <Link
                href={filtro === sit ? '/admin#clinicas' : `/admin?situacao=${sit}#clinicas`}
                aria-current={filtro === sit ? 'true' : undefined}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-surface-alt ${
                  filtro === sit ? 'border-primary' : 'border-border'
                }`}
              >
                <Badge situacao={sit} />
                <span className="font-semibold tabular-nums">{s.bySituacao[sit]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Receita por produto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">Produto</th>
                <th className="pb-2 text-right font-medium">Clínicas</th>
                <th className="pb-2 text-right font-medium">Por mês</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {PRODUCTS.map((p) => (
                <tr key={p}>
                  <td className="py-2">{PRODUCT_INFO[p].name}</td>
                  <td className="py-2 text-right tabular-nums">{s.mrrByProduct[p].clinics}</td>
                  <td className="py-2 text-right tabular-nums">{brl(s.mrrByProduct[p].cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            Pagantes e faturas em aberto. Vale o último valor enviado ao Asaas ou, sem ele, o preço de tabela; descontos combinados à parte não entram.
          </p>
        </Section>

        <Section title="Receita por tamanho">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">Tamanho</th>
                <th className="pb-2 text-right font-medium">Clínicas</th>
                <th className="pb-2 text-right font-medium">Por mês</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {TIERS.map((t) => (
                <tr key={t}>
                  <td className="py-2">{TIER_LABEL[t]}</td>
                  <td className="py-2 text-right tabular-nums">{s.mrrByTier[t].clinics}</td>
                  <td className="py-2 text-right tabular-nums">{brl(s.mrrByTier[t].cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="Clínicas criadas por mês">
          <ul className="space-y-2">
            {s.createdByMonth.map((m) => (
              <li key={m.month} className="flex items-center gap-3 text-sm">
                <span className="w-14 shrink-0 text-muted-foreground">{m.label}</span>
                <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${(m.count / maxMes) * 100}%` }} />
                </span>
                <span className="w-8 text-right font-medium tabular-nums">{m.count}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {s.trialsEndingSoon.length > 0 && (
        <Section title="Teste grátis terminando em até 7 dias">
          <ul className="divide-y divide-border text-sm">
            {s.trialsEndingSoon.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{c.name}</span>
                  <span className="text-muted-foreground"> · {planoDe(c)}</span>
                </span>
                <span className="text-muted-foreground">
                  {c.daysLeft === 1 ? 'último dia' : `faltam ${c.daysLeft} dias`} · {c.appointments30d} consultas e {c.leads} leads ·
                  usou {haQuanto(c.lastActivityAt, now)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <section id="clinicas" className="rounded-xl border border-border bg-surface shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
          <h2 className="text-base font-semibold">
            Clínicas{filtro ? `: ${SITUACAO_LABEL[filtro].toLowerCase()}` : ''}{' '}
            <span className="font-normal text-muted-foreground">({lista.length})</span>
          </h2>
          {filtro && (
            <Link href="/admin#clinicas" className="text-sm text-primary hover:underline">
              Mostrar todas
            </Link>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="border-y border-border bg-surface-alt text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-2 font-medium">Clínica</th>
                <th scope="col" className="px-3 py-2 font-medium">Criada em</th>
                <th scope="col" className="px-3 py-2 font-medium">Plano</th>
                <th scope="col" className="px-3 py-2 font-medium">Situação</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Mensalidade</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Usuários</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Pacientes</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Consultas (30 dias)</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Leads</th>
                <th scope="col" className="px-3 py-2 font-medium">WhatsApp</th>
                <th scope="col" className="px-5 py-2 font-medium">Última atividade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lista.map((c) => (
                <tr key={c.id} className="align-top">
                  <td className="px-5 py-2.5">
                    <div className="font-medium">{c.name}</div>
                    {(c.city || c.state) && (
                      <div className="text-xs text-muted-foreground">{[c.city, c.state].filter(Boolean).join('/')}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{dataBR.format(c.createdAt)}</td>
                  <td className="px-3 py-2.5">{planoDe(c)}</td>
                  <td className="px-3 py-2.5">
                    <Badge situacao={c.situacao} />
                    {c.daysLeft !== null && (c.situacao === 'teste' || c.situacao === 'em_aberto') && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {c.daysLeft === 1 ? 'último dia' : `${c.daysLeft} dias`}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.monthlyCents === null ? '—' : brl(c.monthlyCents)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.activeUsers}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.patients}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.appointments30d}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.leads}</td>
                  <td className="px-3 py-2.5">{c.whatsappConnected ? 'Conectado' : '—'}</td>
                  <td className="px-5 py-2.5 whitespace-nowrap">{haQuanto(c.lastActivityAt, now)}</td>
                </tr>
              ))}
              {lista.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-5 py-8 text-center text-muted-foreground">
                    Nenhuma clínica nesta situação.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
