import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { loadPlatformOverview } from '@/lib/platform-stats-server';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { RISK_DAYS, SITUACAO_LABEL } from '@/lib/platform-stats';
import { SAUDE_LABEL, SAUDES } from '@/lib/platform-health';
import { withHealth } from '@/lib/platform-clinics';
import {
  Badge,
  brl,
  dataBR,
  dataLonga,
  Dot,
  Funil,
  GrowthChart,
  haQuanto,
  Kpi,
  LeadStat,
  PageHeader,
  PAGINA,
  pct,
  planoDe,
  SAUDE_DOT,
  Section,
} from './_ui';

export const metadata = { title: 'Visão geral' };

type Atencao = { key: string; tenantId: string; name: string; dot: string; motivo: string; meta: string };

const verTudo = (href: string, label: string) => (
  <Link
    href={href}
    className="inline-flex items-center gap-1 rounded text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
  >
    {label}
    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
  </Link>
);

/**
 * Visão geral do DreamClin: quanto entra por mês, como a base cresce, quem
 * precisa de atenção hoje e como as clínicas chegam até a assinatura.
 */
export default async function AdminPage() {
  // De novo aqui, e não só no layout: numa navegação o Next pode renderizar só
  // esta página, sem passar pelo layout (renderização parcial).
  await requirePlatformAdmin();
  const now = new Date();
  const { clinics, summary: s, billing: b } = await loadPlatformOverview(now);
  const pagantes = s.bySituacao.pagante + s.bySituacao.em_aberto;
  const comSaude = withHealth(clinics, now);
  const porSaude = Object.fromEntries(SAUDES.map((k) => [k, comSaude.filter((c) => c.health.saude === k).length])) as Record<
    (typeof SAUDES)[number],
    number
  >;
  const naBase = porSaude.saudavel + porSaude.atencao + porSaude.risco;
  const novas = [...clinics].sort((a, b2) => b2.createdAt.getTime() - a.createdAt.getTime()).slice(0, 6);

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
    <div className={PAGINA}>
      <PageHeader title="Visão geral" description={`Todas as clínicas do DreamClin, lidas agora · ${dataLonga.format(now)}`} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
        <div className="sm:col-span-2 lg:col-span-4">
          <LeadStat
            label="Receita recorrente por mês"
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
        <Section
          title="Clínicas no DreamClin"
          meta="ao fim de cada mês"
          action={verTudo('/admin/receita', 'Receita mês a mês')}
          className="lg:col-span-2"
        >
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

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Ativação" meta="todas as clínicas">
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

        <Section title="Saúde da base" meta={`${naBase} clínicas`} action={verTudo('/admin/clinicas?ordem=saude&dir=asc', 'Ver as piores')}>
          <div className="flex h-2 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
            {(['saudavel', 'atencao', 'risco'] as const).map((k) =>
              porSaude[k] ? (
                <span key={k} className={SAUDE_DOT[k]} style={{ width: `${(porSaude[k] / Math.max(1, naBase)) * 100}%` }} />
              ) : null,
            )}
          </div>
          <ul className="mt-5 space-y-1">
            {(['saudavel', 'atencao', 'risco'] as const).map((k) => (
              <li key={k}>
                <Link
                  href={`/admin/clinicas?saude=${k}`}
                  className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Dot className={SAUDE_DOT[k]} />
                  <span className="flex-1">{SAUDE_LABEL[k]}</span>
                  <span className="tabular-nums">{porSaude[k]}</span>
                  <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">{pct(porSaude[k], naBase)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">
            Nota de 0 a 100: uso recente, volume de consultas, implantação (profissional e WhatsApp) e cobrança. Canceladas e sem
            plano ficam fora.
          </p>
        </Section>

        <Section title="Clínicas novas" action={verTudo('/admin/clinicas', 'Ver todas')}>
          <ul className="-mx-2">
            {novas.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/admin/clinicas/${c.id}`}
                  className="flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[planoDe(c), [c.city, c.state].filter(Boolean).join('/')].filter((x) => x && x !== '-').join(' · ') || 'Sem plano'}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-0.5">
                    <Badge situacao={c.situacao} />
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{dataBR.format(c.createdAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
