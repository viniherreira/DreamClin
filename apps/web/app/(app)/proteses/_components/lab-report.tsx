'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { PeriodPicker } from '@/components/fin/report-ui';
import { ErrorText } from '@/components/fin/ui';
import { formatCents } from '@/lib/financeiro/money';
import { presetRange } from '@/lib/financeiro/reports';
import { downloadXlsx } from '@/lib/xlsx';
import { labReportAction, type LabReport } from '../actions';

const media = (d: number | null) => (d === null ? 'Nenhum voltou' : `${String(d).replace('.', ',')} ${d === 1 ? 'dia' : 'dias'}`);

/** Trabalhos enviados no período, por laboratório: quantidade, tempo, atraso, prova repetida e custo. */
export function LabReportView({ today }: { today: string }) {
  const [periodo, setPeriodo] = useState(() => presetRange('quarter', today));
  const [dados, setDados] = useState<LabReport | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    setErro('');
    labReportAction(periodo.from, periodo.to)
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
  }, [periodo]);

  const exportar = (d: LabReport) =>
    downloadXlsx(`proteses-por-laboratorio-${periodo.from}-a-${periodo.to}`, [
      {
        name: 'Por laboratório',
        rows: [
          ['Laboratório', 'Trabalhos', 'Tempo médio (dias)', 'Com atraso', 'Provas repetidas', ...(d.showCost ? ['Custo'] : [])],
          ...d.rows.map((r) => [r.lab, r.count, r.avgDays, r.late, r.extraTryIns, ...(d.showCost ? [r.costCents / 100] : [])]),
        ],
        ...(d.showCost ? { moneyColumns: [5] } : {}),
      },
    ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-surface p-3 shadow-card">
        <PeriodPicker from={periodo.from} to={periodo.to} today={today} presets={['month', 'prev-month', 'quarter', 'prev-quarter', 'semester', 'year', 'prev-year']} onChange={(from, to) => setPeriodo({ from, to })} />
        <button type="button" disabled={!dados?.rows.length} onClick={() => dados && exportar(dados)} className="btn-outline btn-md">
          <Download className="h-4 w-4" aria-hidden="true" /> Baixar planilha
        </button>
      </div>
      <ErrorText>{erro}</ErrorText>
      {dados && dados.rows.length === 0 && <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Nenhum trabalho foi enviado ao laboratório neste período.</p>}
      {dados && dados.rows.length > 0 && (
        <>
          <div className="relative overflow-x-auto rounded-2xl border border-border bg-surface shadow-card">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Laboratório</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Trabalhos</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Tempo médio</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Com atraso</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Provas repetidas</th>
                  {dados.showCost && <th scope="col" className="px-4 py-2.5 text-right font-medium">Custo</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dados.rows.map((r) => (
                  <tr key={r.labId ?? ''}>
                    <th scope="row" className="px-4 py-3 text-left font-medium">{r.lab}</th>
                    <td className="px-4 py-3 text-right tabular-nums">{r.count}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{media(r.avgDays)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${r.late ? 'font-medium text-destructive' : ''}`}>{r.late}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.extraTryIns}</td>
                    {dados.showCost && <td className="px-4 py-3 text-right tabular-nums">{formatCents(r.costCents)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Conta o trabalho pela data do primeiro envio. O tempo médio vai do primeiro envio até a volta definitiva, contando as provas. Prova repetida é da segunda em diante.</p>
        </>
      )}
    </div>
  );
}
