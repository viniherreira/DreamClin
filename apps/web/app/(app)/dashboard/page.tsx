import Link from 'next/link';
import { ArrowRight, ArrowUpRight, CalendarDays, Wallet } from 'lucide-react';
import { WhatsAppAlert } from '@/components/whatsapp-alert';
import { getDashboardData, getSetupStatus, getWhatsAppTrouble } from './actions';
import { SetupChecklist, type SetupStep } from './_components/setup-checklist';
import { currentAccess } from '@/lib/guard';
import { can } from '@/lib/permissions';
import { isSegmentFeature, otherSegmentMessage } from '@/lib/segment';

export const metadata = { title: 'Dashboard' };

function formatCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

const STATUS_META: Record<string, { label: string; dot: string; text: string }> = {
  SCHEDULED: { label: 'Agendado', dot: 'bg-slate-400', text: 'text-muted-foreground' },
  CONFIRMED: { label: 'Confirmado', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  ATTENDED: { label: 'Compareceu', dot: 'bg-sky-500', text: 'text-sky-700 dark:text-sky-400' },
  MISSED: { label: 'Faltou', dot: 'bg-red-500', text: 'text-red-700 dark:text-red-400' },
  CANCELLED: { label: 'Cancelado', dot: 'bg-muted-foreground/40', text: 'text-muted-foreground' },
  RESCHEDULED: { label: 'Remarcado', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ 'outro-tipo'?: string }> }) {
  // Quem abriu o endereço de uma tela do outro tipo de clínica cai aqui, com o motivo.
  const outroTipo = (await searchParams)['outro-tipo'];
  const avisoTipo = isSegmentFeature(outroTipo) ? otherSegmentMessage(outroTipo) : null;
  const [{ today, counts, series, quoteStats, finance, todayIso, dateLabel }, setup, acesso, whatsapp] =
    await Promise.all([getDashboardData(), getSetupStatus(), currentAccess(), getWhatsAppTrouble()]);

  // O dashboard é a única tela que todo mundo abre, então é aqui que o caixa da
  // clínica vazava: o profissional via faturamento do mês sem ter acesso ao
  // Financeiro, e os atalhos levavam a telas que iam recusá-lo.
  const veDinheiro = can(acesso?.role, 'financeiro');
  const veConfig = can(acesso?.role, 'configuracoes');
  const detalhe = (qs: string) => (veDinheiro ? `/financeiro?${qs}#detalhe` : undefined);
  const maxBar = Math.max(1, ...series.map((d) => d.total));
  const monthPeriod = `from=${finance.monthFrom}&to=${finance.monthTo}`;
  const weekFrom = new Date(new Date(`${todayIso}T12:00:00.000Z`).getTime() - 6 * 86400000)
    .toISOString()
    .slice(0, 10);

  // A lista de primeiros passos só mostra passos que a pessoa consegue dar.
  const setupSteps: SetupStep[] = [
    veConfig && { key: 'prof', label: 'Cadastrar um profissional', desc: 'A equipe que aparece na agenda', href: '/configuracoes', cta: 'Adicionar', done: setup.professionals > 0 },
    veConfig &&
      (setup.procedures > 0 && setup.priced === 0
        ? { key: 'proc', label: 'Colocar preço nos procedimentos', desc: 'A lista já vem pronta, falta o valor de cada um', href: '/procedimentos', cta: 'Abrir', done: false }
        : { key: 'proc', label: 'Cadastrar um procedimento', desc: 'Com valor e duração', href: '/procedimentos', cta: 'Adicionar', done: setup.priced > 0 }),
    setup.lots !== null && { key: 'lotes', label: 'Cadastrar seus produtos e lotes', desc: 'Com validade, para usar no mapa de aplicação', href: '/produtos', cta: 'Cadastrar', done: setup.lots > 0 },
    { key: 'appt', label: 'Fazer o primeiro agendamento', desc: 'Marque um horário na agenda', href: '/agenda', cta: 'Agendar', done: setup.appointments > 0 },
    veDinheiro && { key: 'quote', label: 'Criar o primeiro orçamento', desc: 'Envie por link ou PDF', href: '/orcamentos/novo', cta: 'Criar', done: setup.quotes > 0 },
  ].filter((s): s is SetupStep => Boolean(s));

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground first-letter:uppercase">{dateLabel}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/agenda" className="btn-ghost btn-md">
            <CalendarDays className="h-4 w-4" aria-hidden="true" /> Agenda
          </Link>
          {veDinheiro && (
            <Link href={`/financeiro?${monthPeriod}`} className="btn-outline btn-md">
              <Wallet className="h-4 w-4" aria-hidden="true" /> Financeiro
            </Link>
          )}
        </div>
      </header>

      {avisoTipo && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {avisoTipo}
        </p>
      )}

      {whatsapp && <WhatsAppAlert health={whatsapp} className="rounded-lg border px-4 text-sm" />}

      <SetupChecklist steps={setupSteps} />

      {/* KPIs do dia */}
      <section aria-label="Resumo do dia" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Agendados hoje" value={counts.total} hint="no total" href="/agenda" />
        <Kpi
          label="Confirmados"
          value={counts.confirmed}
          hint={`${counts.confirmedPct}% do dia`}
          tone="success"
          href={detalhe(`type=agendamentos&status=CONFIRMED&from=${todayIso}&to=${todayIso}`)}
        />
        <Kpi
          label="A confirmar"
          value={counts.toConfirm}
          hint="aguardando"
          tone="warning"
          href={detalhe(`type=agendamentos&status=SCHEDULED&from=${todayIso}&to=${todayIso}`)}
        />
        <Kpi
          label="Faltas"
          value={counts.missed}
          hint="hoje"
          tone={counts.missed > 0 ? 'danger' : 'muted'}
          href={detalhe(`type=agendamentos&status=MISSED&from=${todayIso}&to=${todayIso}`)}
        />
      </section>

      {/* Caixa do mês — mesmos números do Financeiro */}
      {veDinheiro && (
      <section aria-label="Caixa do mês" className="grid gap-4 sm:grid-cols-3">
        <Money
          label="Recebido no mês"
          value={finance.receivedMonth}
          hint="pagamentos lançados"
          href={`/financeiro?${monthPeriod}`}
          tone="success"
        />
        <Money
          label="A receber"
          value={finance.outstanding}
          hint="orçamentos aprovados em aberto"
          href="/orcamentos?status=ACCEPTED"
        />
        <Money
          label="Vencido"
          value={finance.overdue}
          hint="passou da validade"
          href="/orcamentos?status=ACCEPTED"
          tone={finance.overdue > 0 ? 'danger' : 'muted'}
        />
      </section>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: chart + today's list */}
        <div className="space-y-6 lg:col-span-2">
          {/* 7-day chart */}
          <section className="rounded-xl border border-border bg-surface shadow-card p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Atendimentos · últimos 7 dias</h2>
              {veDinheiro ? (
                <Link
                  href={`/financeiro?type=agendamentos&from=${weekFrom}&to=${todayIso}#detalhe`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {series.reduce((s, d) => s + d.total, 0)} no período
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <span className="text-xs font-medium text-muted-foreground">
                  {series.reduce((s, d) => s + d.total, 0)} no período
                </span>
              )}
            </div>
            <div className="flex items-end justify-between gap-2" role="img" aria-label={`Gráfico de atendimentos: ${series.map((d) => `${d.label} ${d.total}`).join(', ')}`}>
              {series.map((d, i) => (
                <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
                  <div className="flex h-32 w-full items-end justify-center">
                    <div
                      className={`w-full max-w-9 rounded-t-md transition-all ${d.isToday ? 'bg-primary' : 'bg-primary/30'}`}
                      style={{ height: `${(d.total / maxBar) * 100}%`, minHeight: d.total > 0 ? 6 : 2 }}
                      title={`${d.total} atendimento(s)`}
                    />
                  </div>
                  <span className={`text-[11px] capitalize ${d.isToday ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{d.label}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Today's schedule */}
          <section className="rounded-xl border border-border bg-surface shadow-card">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-sm font-semibold">Agenda de hoje</h2>
              <Link href="/agenda" className="text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                Abrir agenda →
              </Link>
            </div>
            {today.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">Nenhum atendimento agendado para hoje.</p>
            ) : (
              <ul className="divide-y divide-border">
                {today.map((a) => {
                  const meta = STATUS_META[a.status] ?? STATUS_META.SCHEDULED;
                  return (
                    <li key={a.id}>
                      <Link
                        href={`/pacientes/${a.patientId}`}
                        className="group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        title={`Abrir prontuário de ${a.patient}`}
                      >
                        <span className="w-12 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{a.time}</span>
                        <span className="h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: a.professionalColor ?? '#94a3b8' }} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{a.patient}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {a.professional}{a.procedure && ` · ${a.procedure}`}
                          </span>
                        </span>
                        <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${meta.text}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                          <span className="hidden sm:inline">{meta.label}</span>
                        </span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Right: quotes — valor aceito é dinheiro, então segue a mesma regra */}
        {veDinheiro && (
        <aside className="space-y-6">
          <section className="rounded-xl border border-border bg-surface shadow-card p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Orçamentos · 30 dias</h2>
              <Link
                href={`/financeiro?type=orcamentos&from=${finance.monthFrom}&to=${finance.monthTo}#detalhe`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Relatório
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Enviados" value={String(quoteStats.sent)} />
                <Stat label="Aceitos" value={String(quoteStats.accepted)} tone="success" />
              </div>
              <div className="rounded-lg bg-surface-alt p-4">
                <p className="text-xs text-muted-foreground">Conversão</p>
                <p className="mt-0.5 text-2xl font-semibold tracking-tight text-primary">{quoteStats.conversion}%</p>
              </div>
              <div className="rounded-lg bg-surface-alt p-4">
                <p className="text-xs text-muted-foreground">Valor aceito</p>
                <p className="mt-0.5 text-xl font-semibold tracking-tight">{formatCurrency(quoteStats.acceptedValue)}</p>
              </div>
              <Link href="/orcamentos" className="flex items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-surface-alt transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                Ver orçamentos
              </Link>
            </div>
          </section>
        </aside>
        )}
      </div>
    </div>
  );
}

type Tone = 'default' | 'success' | 'warning' | 'danger' | 'muted';

const TONE_CLS: Record<Tone, string> = {
  default: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  muted: 'text-muted-foreground',
};

const CARD_CLS =
  'group relative block rounded-xl border border-border bg-surface p-4 shadow-card transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Sem `href` o cartão vira número parado.
 *
 * É o que acontece para quem não alcança o Financeiro: continua vendo quantos
 * atendimentos tem hoje, mas o clique não leva a uma tela que vai recusá-la.
 */
function Kpi({
  label,
  value,
  hint,
  tone = 'default',
  href,
}: {
  label: string;
  value: number;
  hint: string;
  tone?: Tone;
  href?: string;
}) {
  const miolo = (
    <>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tracking-tight ${TONE_CLS[tone]}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </>
  );

  if (!href) {
    return (
      <div className="relative block rounded-xl border border-border bg-surface p-4 shadow-card">
        {miolo}
      </div>
    );
  }

  return (
    <Link href={href} className={CARD_CLS}>
      {miolo}
      <ArrowRight
        className="absolute right-3 top-3 h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden="true"
      />
    </Link>
  );
}

function Money({
  label,
  value,
  hint,
  href,
  tone = 'default',
}: {
  label: string;
  value: number;
  hint: string;
  href: string;
  tone?: Tone;
}) {
  return (
    <Link href={href} className={CARD_CLS}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${TONE_CLS[tone]}`}>
        {formatCurrency(value)}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <ArrowRight
        className="absolute right-3 top-3 h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden="true"
      />
    </Link>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'success' }) {
  return (
    <div className="rounded-lg bg-surface-alt p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold tracking-tight ${tone === 'success' ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>{value}</p>
    </div>
  );
}
