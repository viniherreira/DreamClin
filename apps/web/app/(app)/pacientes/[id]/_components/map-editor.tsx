'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { ErrorText, Field, inputCls } from '@/components/fin/ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useTransition } from '@/components/use-transition';
import { parseQuantity, PLANES, quantityText, regionAt, regionsOf, TECHNIQUES, usageByLot, VIEW_KEYS, VIEWS, type MapPoint, type MapView } from '@/lib/aesthetic';
import { dayBR } from '@/lib/financeiro/dates';
import { concludeMapAction, deleteDraftMap, saveMap } from '../aesthetic-actions';
import type { AestheticData, MapRow } from '../aesthetic-data';
import { MapFigure } from './map-figure';
import { BackButton, PointsTable, Totals, viewsOf } from './map-section';

const texto = (cent: number) => String(cent / 100).replace('.', ',');

/** Edição do rascunho: escolhe o lote e a quantidade uma vez e clica no desenho. Salva sozinho. */
export function MapEditor({ patientId, mapa, data, professionals, onClose }: { patientId: string; mapa: MapRow | null; data: AestheticData; professionals: { id: string; name: string }[]; onClose: () => void }) {
  const primeiro = mapa ? undefined : data.appointments[0];
  const [title, setTitle] = useState(mapa?.title ?? 'Aplicação');
  const [appointmentId, setAppointmentId] = useState(mapa?.appointmentId ?? primeiro?.id ?? '');
  const [professionalId, setProfessionalId] = useState(mapa?.professionalId ?? primeiro?.professionalId ?? (professionals.length === 1 ? professionals[0].id : ''));
  const [notes, setNotes] = useState(mapa?.notes ?? '');
  const [points, setPoints] = useState<MapPoint[]>(mapa?.points ?? []);
  const [view, setView] = useState<MapView>(mapa ? viewsOf(mapa)[0] : 'FACE_FRONT');
  const [sel, setSel] = useState<number | null>(null);

  // O que vai no próximo ponto.
  const [lotId, setLotId] = useState(data.lots.find((l) => l.id === mapa?.points.at(-1)?.lotId)?.id ?? data.lots[0]?.id ?? '');
  const [quantity, setQuantity] = useState('1');
  const [shape, setShape] = useState<MapPoint['shape']>('POINT');
  const [plane, setPlane] = useState('');
  const [technique, setTechnique] = useState('');

  const [erro, setErro] = useState('');
  const [situacao, setSituacao] = useState<'parado' | 'salvando' | 'salvo'>(mapa ? 'salvo' : 'parado');
  const [concluindo, setConcluindo] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [pending, start] = useTransition();

  // ── Salvamento sozinho ────────────────────────────────────────────────────
  // Um envio por vez, na ordem: o primeiro cria o rascunho e os outros mexem nele.
  const [rascunhoId, setRascunhoId] = useState<string | null>(mapa?.id ?? null);
  const idRef = useRef<string | null>(mapa?.id ?? null);
  const fila = useRef<Promise<boolean>>(Promise.resolve(true));
  const sujo = useRef(false);
  const encerrado = useRef(false);
  const atualRef = useRef({ title, appointmentId, professionalId, notes, points });
  atualRef.current = { title, appointmentId, professionalId, notes, points };

  function salvar(): Promise<boolean> {
    if (!sujo.current) return fila.current;
    sujo.current = false;
    setSituacao('salvando');
    fila.current = fila.current.then(async () => {
      const { points: pts, ...resto } = atualRef.current;
      const r = await saveMap(patientId, idRef.current, {
        ...resto,
        points: pts.map((p) => ({ view: p.view, shape: p.shape, x: p.x, y: p.y, radius: p.radius, region: p.region, lotId: p.lotId ?? '', quantity: p.quantity, plane: p.plane, technique: p.technique, note: p.note })),
      }).catch(() => ({ ok: false as const, message: 'Não deu para salvar. Confira a internet e tente de novo.' }));
      if (r.ok) {
        idRef.current = r.id;
        setRascunhoId(r.id);
        setErro('');
        setSituacao('salvo');
      } else {
        sujo.current = true;
        setErro(r.message);
        setSituacao('parado');
      }
      return r.ok;
    });
    return fila.current;
  }

  const primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    // Mapa novo e ainda vazio não vira rascunho na lista.
    if (!idRef.current && !points.length) return;
    sujo.current = true;
    setSituacao('parado');
    const t = setTimeout(() => void salvar(), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, appointmentId, professionalId, notes, points]);

  // Trocou de aba antes do prazo: salva o que falta.
  useEffect(() => {
    return () => {
      if (sujo.current && !encerrado.current) void salvar();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Pontos ────────────────────────────────────────────────────────────────
  const lote = data.lots.find((l) => l.id === lotId);
  const usado = lote ? points.reduce((s, p) => s + (p.lotId === lote.id ? p.quantity : 0), 0) : 0;
  const passou = lote !== undefined && usado > lote.balance;

  function marcar(x: number, y: number, regiao?: string) {
    const q = parseQuantity(quantity);
    if (!lote) return setErro('Escolha o produto e o lote antes de marcar.');
    if (q === null) return setErro('Informe a quantidade de cada ponto.');
    setErro('');
    setPoints((l) => [
      ...l,
      {
        view,
        shape,
        x,
        y,
        radius: shape === 'AREA' ? 80 : null,
        region: regiao ?? regionAt(view, x, y),
        productName: lote.product,
        lotId: lote.id,
        lotNumber: lote.number,
        quantity: q,
        unit: lote.unit,
        plane: plane || null,
        technique: technique || null,
        note: null,
      },
    ]);
    setSel(points.length);
  }
  const mudar = (i: number, p: Partial<MapPoint>) => setPoints((l) => l.map((x, n) => (n === i ? { ...x, ...p } : x)));

  const concluir = () =>
    start(async () => {
      const salvou = await salvar();
      const r = salvou && idRef.current ? await concludeMapAction(idRef.current) : null;
      if (r?.ok) {
        encerrado.current = true;
        onClose();
        return;
      }
      if (r) setErro(r.message);
      setConcluindo(false);
    });

  // O ponto escolhido aparece na lista, sem tirar a tela do desenho.
  const listaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const caixa = listaRef.current;
    const linha = sel === null ? null : caixa?.querySelectorAll('li')[sel];
    if (!caixa || !linha) return;
    const topo = linha.offsetTop - caixa.offsetTop;
    if (topo < caixa.scrollTop) caixa.scrollTop = topo;
    else if (topo + linha.offsetHeight > caixa.scrollTop + caixa.clientHeight) caixa.scrollTop = topo + linha.offsetHeight - caixa.clientHeight;
  }, [sel, points.length]);

  const ponto = sel === null ? undefined : points[sel];
  const loteRuim = points.some((p) => !data.lots.some((l) => l.id === p.lotId));

  return (
    <section aria-label={mapa ? 'Editar mapa' : 'Novo mapa'} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <BackButton
          onClick={() =>
            start(async () => {
              if (await salvar()) onClose();
            })
          }
        />
        <span role="status" className="mr-auto text-xs text-muted-foreground">
          {situacao === 'salvando' ? 'Salvando...' : situacao === 'salvo' ? 'Rascunho salvo' : ''}
        </span>
        {rascunhoId && (
          <button type="button" onClick={() => setExcluindo(true)} className="btn-ghost btn-sm">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Excluir rascunho
          </button>
        )}
        <button type="button" disabled={pending || !points.length} onClick={() => setConcluindo(true)} className="btn-primary btn-sm">
          Concluir mapa
        </button>
      </div>
      <ErrorText>{erro}</ErrorText>

      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border bg-surface p-4 shadow-card sm:grid-cols-2 lg:grid-cols-[1fr_1.6fr_1fr]">
        <Field label="Nome do mapa">{(id) => <input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={inputCls} />}</Field>
        <Field label="Atendimento">
          {(id) =>
            data.appointments.length ? (
              <select
                id={id}
                value={appointmentId}
                onChange={(e) => {
                  setAppointmentId(e.target.value);
                  const a = data.appointments.find((x) => x.id === e.target.value);
                  if (a) setProfessionalId(a.professionalId);
                }}
                className={`${inputCls} truncate`}
              >
                <option value="">Escolher</option>
                {data.appointments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <p id={id} className="text-sm text-muted-foreground">
                Este paciente não tem atendimento.{' '}
                <Link href={`/agenda?novo=1&paciente=${patientId}`} className="font-medium text-primary hover:underline">
                  Agendar agora
                </Link>
              </p>
            )
          }
        </Field>
        <Field label="Profissional">
          {(id) => (
            <select id={id} value={professionalId} onChange={(e) => setProfessionalId(e.target.value)} className={inputCls}>
              <option value="">Não informar</option>
              {professionals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="self-start rounded-2xl border border-border bg-surface p-4 shadow-card lg:sticky lg:top-28">
          <div role="group" aria-label="Desenho" className="flex flex-wrap gap-1.5">
            {VIEW_KEYS.map((v) => {
              const n = points.filter((p) => p.view === v).length;
              return (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`rounded-full border px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${view === v ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}>
                  {VIEWS[v]}
                  {n > 0 && <span className="ml-1 tabular-nums">({n})</span>}
                </button>
              );
            })}
          </div>
          <MapFigure view={view} points={points} selected={sel} onMark={marcar} onSelect={setSel} className="mx-auto mt-3 h-auto max-h-[min(62vh,600px)] w-full" />
          <label className="mx-auto mt-3 flex max-w-sm flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">
            <span className="shrink-0 text-muted-foreground">Ou marque por região</span>
            <select
              value=""
              onChange={(e) => {
                const r = regionsOf(view).find((x) => x.name === e.target.value);
                if (r) marcar(r.x, r.y, r.name);
              }}
              className={`${inputCls} min-w-0 sm:flex-1`}
            >
              <option value="">Escolher</option>
              {regionsOf(view).map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="space-y-4">
          <div role="group" aria-labelledby="proximo-ponto" className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-card">
            <p id="proximo-ponto" className="text-sm font-semibold">
              Próximo ponto
            </p>
            {data.lots.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {data.hasProducts ? 'Nenhum lote pode ser aplicado hoje: os que existem venceram, acabaram ou foram descartados.' : 'Você ainda não cadastrou produtos.'}{' '}
                <Link href="/produtos" className="font-medium text-primary hover:underline">
                  Abrir Produtos e lotes
                </Link>
              </p>
            ) : (
              <>
                <Field label="Produto e lote">
                  {(id) => (
                    <select id={id} value={lotId} onChange={(e) => setLotId(e.target.value)} className={inputCls}>
                      {data.lots.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.product}, lote {l.number}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                {lote && (
                  <p className={`!mt-1 text-xs ${passou ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>
                    {passou ? `Este mapa passa do saldo do lote em ${quantityText(usado - lote.balance, lote.unit)}.` : `Sobram ${quantityText(lote.balance - usado, lote.unit)} no lote. Usar até ${dayBR(lote.lastDay)}.`}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Field label={`Quantidade${lote ? ` (${lote.unit})` : ''}`}>{(id) => <input id={id} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={inputCls} />}</Field>
                  <Field label="Marcar">
                    {(id) => (
                      <select id={id} value={shape} onChange={(e) => setShape(e.target.value as MapPoint['shape'])} className={inputCls}>
                        <option value="POINT">Ponto</option>
                        <option value="AREA">Área</option>
                      </select>
                    )}
                  </Field>
                  <OptionalSelect label="Plano" options={PLANES} value={plane} onChange={setPlane} />
                  <OptionalSelect label="Técnica" options={TECHNIQUES} value={technique} onChange={setTechnique} />
                </div>
              </>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-surface p-4 shadow-card">
            {points.length > 0 && (
              <div className="mb-3 border-b border-border pb-3">
                <Totals points={points} />
              </div>
            )}
            {loteRuim && <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Há ponto com lote que não pode mais ser aplicado. Troque o lote do ponto antes de concluir.</p>}
            <div ref={listaRef} className="max-h-72 overflow-y-auto">
              <PointsTable
                points={points}
                selected={sel}
                onSelect={(i) => {
                  setSel(i);
                  setView(points[i].view);
                }}
              />
            </div>
            {ponto && sel !== null && (
              <div className="mt-3 space-y-3 border-t border-border pt-3" role="group" aria-label={`Ponto ${sel + 1}`}>
                <p className="text-sm font-semibold">Ponto {sel + 1}</p>
                <PointEditor key={sel} ponto={ponto} lots={data.lots} onChange={(p) => mudar(sel, p)} />
                <button
                  type="button"
                  onClick={() => {
                    setPoints((l) => l.filter((_, n) => n !== sel));
                    setSel(null);
                  }}
                  className="btn-ghost btn-sm"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Tirar este ponto
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-surface p-4 shadow-card">
            <Field label="Observações do mapa" hint="Vão junto para a evolução.">
              {(id) => <textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} className={`${inputCls} !h-auto resize-y py-2`} />}
            </Field>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={concluindo}
        onOpenChange={setConcluindo}
        title="Concluir o mapa?"
        description={`Depois de concluído, o mapa não muda mais. A evolução é escrita e o saldo baixa: ${usageByLot(points)
          .map((u) => `${quantityText(u.quantity, u.unit)} de ${u.productName} (lote ${u.lotNumber})`)
          .join(', ')}.`}
        confirmLabel="Concluir"
        pendingLabel="Concluindo..."
        pending={pending}
        onConfirm={concluir}
      />
      <ConfirmDialog
        open={excluindo}
        onOpenChange={setExcluindo}
        title="Excluir este rascunho?"
        description="Os pontos marcados somem. Nenhum lote foi mexido ainda."
        confirmLabel="Excluir"
        pendingLabel="Excluindo..."
        pending={pending}
        onConfirm={() =>
          start(async () => {
            encerrado.current = true;
            await fila.current;
            const r = await deleteDraftMap(patientId, idRef.current ?? '');
            if (r.ok) return onClose();
            encerrado.current = false;
            setExcluindo(false);
            setErro(r.message);
          })
        }
      />
    </section>
  );
}

function OptionalSelect({ label, options, value, onChange }: { label: string; options: Record<string, string>; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          <option value="">Não informar</option>
          {Object.entries(options).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function PointEditor({ ponto, lots, onChange }: { ponto: MapPoint; lots: AestheticData['lots']; onChange: (p: Partial<MapPoint>) => void }) {
  const [q, setQ] = useState(texto(ponto.quantity));
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Região">{(id) => <input id={id} value={ponto.region ?? ''} onChange={(e) => onChange({ region: e.target.value || null })} maxLength={80} className={inputCls} />}</Field>
      <Field label={`Quantidade (${ponto.unit})`}>
        {(id) => (
          <input
            id={id}
            inputMode="decimal"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              const n = parseQuantity(e.target.value);
              if (n !== null) onChange({ quantity: n });
            }}
            onBlur={() => setQ(texto(ponto.quantity))}
            className={inputCls}
          />
        )}
      </Field>
      <Field label="Produto e lote" className="col-span-2">
        {(id) => (
          <select
            id={id}
            value={ponto.lotId ?? ''}
            onChange={(e) => {
              const l = lots.find((x) => x.id === e.target.value);
              if (l) onChange({ lotId: l.id, lotNumber: l.number, productName: l.product, unit: l.unit });
            }}
            className={inputCls}
          >
            {!lots.some((l) => l.id === ponto.lotId) && (
              <option value={ponto.lotId ?? ''}>
                {ponto.productName}, lote {ponto.lotNumber} (não pode ser aplicado)
              </option>
            )}
            {lots.map((l) => (
              <option key={l.id} value={l.id}>
                {l.product}, lote {l.number}
              </option>
            ))}
          </select>
        )}
      </Field>
      <OptionalSelect label="Plano" options={PLANES} value={ponto.plane ?? ''} onChange={(v) => onChange({ plane: v || null })} />
      <OptionalSelect label="Técnica" options={TECHNIQUES} value={ponto.technique ?? ''} onChange={(v) => onChange({ technique: v || null })} />
      {ponto.shape === 'AREA' && (
        <Field label="Tamanho da área" className="col-span-2">
          {(id) => <input id={id} type="range" min={20} max={300} value={ponto.radius ?? 80} onChange={(e) => onChange({ radius: Number(e.target.value) })} className="w-full" />}
        </Field>
      )}
      <Field label="Nota" className="col-span-2">
        {(id) => <input id={id} value={ponto.note ?? ''} onChange={(e) => onChange({ note: e.target.value || null })} maxLength={200} className={inputCls} />}
      </Field>
    </div>
  );
}
