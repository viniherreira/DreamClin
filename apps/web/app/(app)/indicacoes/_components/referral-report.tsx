'use client';

import { useEffect, useState } from 'react';
import { Download, MessageCircle } from 'lucide-react';
import { PeriodPicker } from '@/components/fin/report-ui';
import { ErrorText } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { formatCents } from '@/lib/financeiro/money';
import { presetRange } from '@/lib/financeiro/reports';
import { STAGE_LABEL, STAGES, type RankingRow } from '@/lib/referrals';
import { downloadXlsx } from '@/lib/xlsx';
import { referralReportAction, thankReferrer, type ReportData } from '../actions';

const pct = (v: number | null) => (v === null ? 'Sem indicações' : `${Math.round(v * 100)}%`);

/** Indicações que chegaram no período: etapas, conversão, valor e quem mais indica. */
export function ReferralReportView({ today, thanksReady }: { today: string; thanksReady: boolean }) {
  const [periodo, setPeriodo] = useState(() => presetRange('quarter', today));
  const [dados, setDados] = useState<ReportData | null>(null);
  const [vez, setVez] = useState(0);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    setErro('');
    referralReportAction(periodo.from, periodo.to)
      .then((r) => {
        if (!vivo) return;
        if (r.ok) setDados(r.data);
        else setErro(r.message);
      })
      .catch(() => {
        if (vivo) setErro('Não deu para carregar o relatório. Confira a internet e tente de novo.');
      });
    return () => {
      vivo = false;
    };
  }, [periodo, vez]);

  const exportar = (d: ReportData) =>
    downloadXlsx(`indicacoes-${periodo.from}-a-${periodo.to}`, [
      { name: 'Etapas', rows: [['Etapa', 'Indicações'], ...STAGES.map((s) => [STAGE_LABEL[s], d.byStage[s]])] },
      {
        name: 'Quem indica',
        rows: [
          ['Quem indicou', 'Indicações', 'Aprovaram orçamento', 'Recompensadas', ...(d.showMoney ? ['Orçamentos aprovados', 'Recebido'] : [])],
          ...d.ranking.map((r) => [r.referrer, r.total, r.approved, r.rewarded, ...(d.showMoney ? [r.approvedCents / 100, r.receivedCents / 100] : [])]),
        ],
        ...(d.showMoney ? { moneyColumns: [4, 5] } : {}),
      },
    ]);

  return <ReportBody periodo={periodo} today={today} dados={dados} erro={erro} thanksReady={thanksReady} onPeriod={(from, to) => setPeriodo({ from, to })} onExport={exportar} onThanked={() => setVez((v) => v + 1)} />;
}

export interface ReportBodyProps {
  periodo: { from: string; to: string };
  today: string;
  dados: ReportData | null;
  erro: string;
  thanksReady: boolean;
  onPeriod: (from: string, to: string) => void;
  onExport: (d: ReportData) => void;
  onThanked: () => void;
}

export function ReportBody({ periodo, today, dados: d, erro, thanksReady, onPeriod, onExport, onThanked }: ReportBodyProps) {
  const maior = d ? Math.max(1, ...STAGES.map((s) => d.byStage[s])) : 1;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-surface p-3 shadow-card">
        <PeriodPicker from={periodo.from} to={periodo.to} today={today} presets={['month', 'prev-month', 'quarter', 'prev-quarter', 'semester', 'year', 'prev-year']} onChange={onPeriod} />
        <button type="button" disabled={!d?.total} onClick={() => d && onExport(d)} className="btn-outline btn-md">
          <Download className="h-4 w-4" aria-hidden="true" /> Baixar planilha
        </button>
      </div>
      <ErrorText>{erro}</ErrorText>
      {d && d.total === 0 && <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma indicação chegou neste período.</p>}
      {d && d.total > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card lg:grid-cols-4">
            <Numero rotulo="Indicações" valor={String(d.total)} />
            <Numero rotulo="Aprovaram orçamento" valor={pct(d.conversion)} detalhe={`${d.approved} de ${d.total}`} />
            {d.showMoney && <Numero rotulo="Orçamentos aprovados" valor={formatCents(d.approvedCents)} />}
            {d.showMoney && <Numero rotulo="Já recebido" valor={formatCents(d.receivedCents)} />}
          </dl>
          <section aria-labelledby="etapas-indicacao" className="rounded-2xl border border-border bg-surface p-5 shadow-card">
            <h2 id="etapas-indicacao" className="text-sm font-semibold">
              Onde estão hoje
            </h2>
            <ul className="mt-3 space-y-2.5">
              {STAGES.map((s) => (
                <li key={s} className="grid grid-cols-[9.5rem_1fr_2rem] items-center gap-3 text-sm sm:grid-cols-[12rem_1fr_2rem]">
                  <span>{STAGE_LABEL[s]}</span>
                  <span className="h-2.5 rounded-r bg-surface-alt" aria-hidden="true">
                    <span className="block h-full rounded-r bg-primary" style={{ width: `${(d.byStage[s] / maior) * 100}%` }} />
                  </span>
                  <span className="text-right font-medium tabular-nums">{d.byStage[s]}</span>
                </li>
              ))}
            </ul>
          </section>
          <Ranking rows={d.ranking} showMoney={d.showMoney} thanksReady={thanksReady} onThanked={onThanked} />
          <p className="text-xs text-muted-foreground">Conta a indicação pela data em que ela chegou. A etapa e os valores são de hoje, e incluem tudo o que a pessoa indicada aprovou e pagou.</p>
        </>
      )}
    </div>
  );
}

function Numero({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 text-xl font-semibold tabular-nums">{valor}</dd>
      {detalhe && <dd className="text-xs text-muted-foreground">{detalhe}</dd>}
    </div>
  );
}

function Ranking({ rows, showMoney, thanksReady, onThanked }: { rows: RankingRow[]; showMoney: boolean; thanksReady: boolean; onThanked: () => void }) {
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <section aria-labelledby="quem-indica" className="space-y-2">
      <h2 id="quem-indica" className="text-sm font-semibold">
        Quem mais indica
      </h2>
      <ErrorText>{erro}</ErrorText>
      {!thanksReady && <p className="text-xs text-muted-foreground">O agradecimento pelo WhatsApp fica aguardando a Meta aprovar o texto. Envie em Configurações, Comunicação, &quot;Agradecer a indicação&quot;.</p>}
      <div className="relative overflow-x-auto rounded-2xl border border-border bg-surface shadow-card">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-medium">Quem indicou</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Indicações</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Aprovaram</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Recompensadas</th>
              {showMoney && <th scope="col" className="px-4 py-2.5 text-right font-medium">Já recebido</th>}
              <th scope="col" className="px-4 py-2.5"><span className="sr-only">Agradecer</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.referrerId ?? `nome:${r.referrer}`}>
                <th scope="row" className="px-4 py-3 text-left font-medium">{r.referrer}</th>
                <td className="px-4 py-3 text-right tabular-nums">{r.total}</td>
                <td className="px-4 py-3 text-right tabular-nums">{r.approved}</td>
                <td className="px-4 py-3 text-right tabular-nums">{r.rewarded}</td>
                {showMoney && <td className="px-4 py-3 text-right tabular-nums">{formatCents(r.receivedCents)}</td>}
                <td className="whitespace-nowrap px-4 py-2 text-right">
                  {!r.referrerId ? (
                    <span className="text-xs text-muted-foreground">Não é paciente</span>
                  ) : r.toThank === 0 ? (
                    <span className="text-xs text-muted-foreground">Já agradecido</span>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || !thanksReady}
                      aria-label={`Agradecer ${r.referrer} pelo WhatsApp`}
                      onClick={() =>
                        start(async () => {
                          setErro('');
                          const res = await thankReferrer(r.referrerId!).catch(() => ({ ok: false as const, message: 'Não deu para enviar. Confira a internet e tente de novo.' }));
                          if (res.ok) onThanked();
                          else setErro(`${r.referrer}: ${res.message}`);
                        })
                      }
                      className="btn-outline btn-sm"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> Agradecer pelo WhatsApp
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
