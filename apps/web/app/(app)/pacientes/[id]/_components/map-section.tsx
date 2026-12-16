'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Columns2, Plus, Printer } from 'lucide-react';
import { Badge, inputCls } from '@/components/fin/ui';
import { pointColors, pointDetail, quantityText, usageByLot, VIEW_KEYS, VIEWS, type MapPoint, type MapView } from '@/lib/aesthetic';
import type { AestheticData, MapRow } from '../aesthetic-data';
import { MapEditor } from './map-editor';
import { MapFigure } from './map-figure';

type Tela = { tipo: 'lista' } | { tipo: 'editar'; mapa: MapRow | null } | { tipo: 'ver'; id: string } | { tipo: 'comparar'; a: string; b: string };

export const viewsOf = (m: Pick<MapRow, 'points'>): MapView[] => {
  const usadas = VIEW_KEYS.filter((v) => m.points.some((p) => p.view === v));
  return usadas.length ? usadas : ['FACE_FRONT'];
};

export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Mapas
    </button>
  );
}

/** Mapas de aplicação do paciente: lista, edição do rascunho, leitura e comparação. */
export function MapSection({ patientId, data, professionals, inicio = { tipo: 'lista' } }: { patientId: string; data: AestheticData; professionals: { id: string; name: string }[]; inicio?: Tela }) {
  const router = useRouter();
  const [tela, setTela] = useState<Tela>(inicio);
  const lista = () => setTela({ tipo: 'lista' });
  const { maps } = data;

  if (tela.tipo === 'editar') {
    return (
      <MapEditor
        patientId={patientId}
        mapa={tela.mapa}
        data={data}
        professionals={professionals}
        onClose={() => {
          lista();
          router.refresh();
        }}
      />
    );
  }
  const visto = tela.tipo === 'ver' ? maps.find((m) => m.id === tela.id) : null;
  const outro = visto && maps.find((m) => m.id !== visto.id);
  if (visto) return <MapReader patientId={patientId} mapa={visto} onBack={lista} onCompare={outro ? () => setTela({ tipo: 'comparar', a: outro.id, b: visto.id }) : undefined} />;
  if (tela.tipo === 'comparar') return <MapCompare maps={maps} a={tela.a} b={tela.b} onChange={(a, b) => setTela({ tipo: 'comparar', a, b })} onBack={lista} />;

  return (
    <section aria-labelledby="mapas-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="mapas-titulo" className="mr-auto text-sm font-semibold">
          Mapas de aplicação
        </h2>
        {maps.length > 1 && (
          <button type="button" onClick={() => setTela({ tipo: 'comparar', a: maps[1].id, b: maps[0].id })} className="btn-outline btn-sm">
            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" /> Comparar
          </button>
        )}
        <button type="button" onClick={() => setTela({ tipo: 'editar', mapa: null })} className="btn-primary btn-sm">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Novo mapa
        </button>
      </div>
      {maps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-12 text-center text-sm">
          <p className="font-medium">Nenhum mapa ainda</p>
          <p className="mx-auto mt-1 max-w-md text-muted-foreground">Marque no desenho onde aplicou, com qual lote e quanto. Ao concluir, a evolução é escrita e o lote recebe a baixa.</p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {maps.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => setTela(m.status === 'DRAFT' ? { tipo: 'editar', mapa: m } : { tipo: 'ver', id: m.id })}
                className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-3 text-left shadow-card transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <MapFigure view={viewsOf(m)[0]} points={m.points} numbers={false} className="h-24 w-20 shrink-0" />
                <span className="min-w-0 space-y-1">
                  <span className="block truncate text-sm font-semibold">{m.title}</span>
                  <span className="block text-xs text-muted-foreground">{[m.date, m.professional].filter(Boolean).join(' · ')}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {usageByLot(m.points)
                      .map((u) => `${u.productName} ${quantityText(u.quantity, u.unit)}`)
                      .join(', ') || 'Nenhum ponto'}
                  </span>
                  <Badge tone={m.status === 'DONE' ? 'green' : 'amber'}>{m.status === 'DONE' ? 'Concluído' : 'Rascunho'}</Badge>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A tabela dos pontos, com a cor de cada lote. */
export function PointsTable({ points, selected, onSelect }: { points: readonly MapPoint[]; selected?: number | null; onSelect?: (i: number) => void }) {
  const cores = pointColors(points);
  if (!points.length) return <p className="py-4 text-center text-sm text-muted-foreground">Nenhum ponto marcado.</p>;
  return (
    <ol className="divide-y divide-border">
      {points.map((p, i) => {
        const linha = (
          <>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: cores[i] }}>
              {i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{p.region ?? 'Sem região'}</span>
              <span className="block truncate text-xs text-muted-foreground">{[`${p.productName}, lote ${p.lotNumber ?? '-'}`, pointDetail(p), p.note].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="shrink-0 text-sm font-medium tabular-nums">{quantityText(p.quantity, p.unit)}</span>
          </>
        );
        return (
          <li key={i}>
            {onSelect ? (
              <button type="button" aria-pressed={selected === i} onClick={() => onSelect(i)} className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring ${selected === i ? 'bg-primary/10' : 'hover:bg-surface-alt'}`}>
                {linha}
              </button>
            ) : (
              <div className="flex items-center gap-2.5 px-2 py-2">{linha}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Totals({ points }: { points: readonly MapPoint[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {usageByLot(points).map((u) => (
        <li key={u.lotId ?? u.productName} className="flex justify-between gap-3">
          <span className="min-w-0 truncate">
            {u.productName} <span className="text-muted-foreground">lote {u.lotNumber ?? '-'}</span>
          </span>
          <span className="shrink-0 font-semibold tabular-nums">{quantityText(u.quantity, u.unit)}</span>
        </li>
      ))}
    </ul>
  );
}

function MapReader({ patientId, mapa, onBack, onCompare }: { patientId: string; mapa: MapRow; onBack: () => void; onCompare?: () => void }) {
  return (
    <section aria-label={mapa.title} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <BackButton onClick={onBack} />
        <div className="mr-auto">
          <h2 className="text-base font-semibold">{mapa.title}</h2>
          <p className="text-xs text-muted-foreground">{[mapa.date, mapa.professional].filter(Boolean).join(' · ')}</p>
        </div>
        {onCompare && (
          <button type="button" onClick={onCompare} className="btn-outline btn-sm">
            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" /> Comparar
          </button>
        )}
        <a href={`/pacientes/${patientId}/mapa/${mapa.id}`} target="_blank" rel="noreferrer" className="btn-outline btn-sm">
          <Printer className="h-3.5 w-3.5" aria-hidden="true" /> Imprimir
        </a>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-wrap justify-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-card">
          {viewsOf(mapa).map((v) => (
            <figure key={v} className="w-full max-w-72 text-center">
              <MapFigure view={v} points={mapa.points} className="h-auto max-h-[420px] w-full" />
              <figcaption className="mt-1 text-xs text-muted-foreground">{VIEWS[v]}</figcaption>
            </figure>
          ))}
        </div>
        <div className="space-y-4 self-start rounded-2xl border border-border bg-surface p-4 shadow-card">
          <Totals points={mapa.points} />
          <div className="border-t border-border pt-2">
            <PointsTable points={mapa.points} />
          </div>
          {mapa.notes && <p className="whitespace-pre-wrap border-t border-border pt-3 text-sm">{mapa.notes}</p>}
        </div>
      </div>
    </section>
  );
}

function MapCompare({ maps, a, b, onChange, onBack }: { maps: MapRow[]; a: string; b: string; onChange: (a: string, b: string) => void; onBack: () => void }) {
  const pares = [maps.find((m) => m.id === a) ?? maps[0], maps.find((m) => m.id === b) ?? maps[0]] as const;
  // As mesmas vistas nos dois lados, para olhar lado a lado.
  const vistas = VIEW_KEYS.filter((v) => pares.some((m) => viewsOf(m).includes(v)));
  return (
    <section aria-label="Comparar mapas" className="space-y-4">
      <BackButton onClick={onBack} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {pares.map((m, lado) => (
          <div key={lado} className="min-w-0 space-y-3 rounded-2xl border border-border bg-surface p-3 shadow-card sm:p-4">
            <select aria-label={lado === 0 ? 'Mapa da esquerda' : 'Mapa da direita'} value={m.id} onChange={(e) => (lado === 0 ? onChange(e.target.value, pares[1].id) : onChange(pares[0].id, e.target.value))} className={inputCls}>
              {maps.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.date} · {x.title}
                  {x.status === 'DRAFT' ? ' (rascunho)' : ''}
                </option>
              ))}
            </select>
            {vistas.map((v) => (
              <figure key={v} className="text-center">
                <MapFigure view={v} points={m.points} className="mx-auto h-auto max-h-[420px] w-full max-w-72" />
                <figcaption className="mt-1 text-xs text-muted-foreground">{VIEWS[v]}</figcaption>
              </figure>
            ))}
            <div className="border-t border-border pt-3">
              <Totals points={m.points} />
            </div>
            <PointsTable points={m.points} />
          </div>
        ))}
      </div>
    </section>
  );
}
