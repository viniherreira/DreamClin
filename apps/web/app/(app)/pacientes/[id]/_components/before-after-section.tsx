'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Lock, Smartphone, Trash2 } from 'lucide-react';
import { AngleTiles } from '@/components/angle-tiles';
import { directUpload } from '@/components/direct-upload';
import { Badge, ErrorText, Panel } from '@/components/fin/ui';
import { ShareLink } from '@/components/share-link';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useTransition } from '@/components/use-transition';
import { angleKey, angleName, comparableGroups, CONSENT_LABEL, CONSENT_STATE_LABEL, type ConsentState } from '@/lib/before-after';
import { dayBR, daysBetween } from '@/lib/financeiro/dates';
import { instantDateBR } from '@/lib/tz';
import { deleteFileAction } from '../docs-actions';
import { createPhotoSession, finishPhotoUpload, requestImageConsent, revokeImageConsent, startPhotoUpload } from '../before-after-actions';
import type { BeforeAfterData, BeforeAfterPhotoRow, ConsentRow } from '../before-after-data';

const selectCls = 'h-9 w-full rounded-lg border border-border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Antes e depois: autorizações, fotos novas por ângulo, comparação e o histórico. */
export function BeforeAfterSection({ patientId, data, phone }: { patientId: string; data: BeforeAfterData; phone: string }) {
  const divulgacao = data.consents.find((c) => c.kind === 'DISCLOSURE')?.state === 'SIGNED';
  return (
    <div className="space-y-4">
      <Compare patientId={patientId} photos={data.photos} canExport={divulgacao} />
      <NewPhotos patientId={patientId} data={data} />
      <Consents patientId={patientId} consents={data.consents} phone={phone} />
      <Gallery data={data} />
    </div>
  );
}

// ─── Comparação ─────────────────────────────────────────────────────────────

function Compare({ patientId, photos, canExport }: { patientId: string; photos: BeforeAfterPhotoRow[]; canExport: boolean }) {
  const grupos = useMemo(() => comparableGroups(photos), [photos]);
  const [chave, setChave] = useState('');
  const [modo, setModo] = useState<'lado' | 'deslizar'>('lado');
  const [par, setPar] = useState<{ antes?: string; depois?: string }>({});
  const [marca, setMarca] = useState(true);
  const g = grupos.find((x) => x.key === chave) ?? grupos[0];
  if (!g) {
    return (
      <Panel title="Comparar">
        <p className="text-sm text-muted-foreground">{photos.length ? 'Falta a segunda foto de um mesmo ângulo para comparar.' : 'Tire as fotos antes do procedimento. Na volta, repita os mesmos ângulos e a comparação aparece aqui.'}</p>
      </Panel>
    );
  }
  const antes = g.photos.find((p) => p.id === par.antes) ?? g.photos[0];
  const depois = g.photos.find((p) => p.id === par.depois && p.id !== antes.id) ?? g.photos.filter((p) => p.id !== antes.id).at(-1)!;
  const dias = daysBetween(antes.takenOn, depois.takenOn);
  const podeExportar = canExport && dias >= 0;
  return (
    <Panel
      title="Comparar"
      action={
        <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Jeito de comparar">
          {(
            [
              ['lado', 'Lado a lado'],
              ['deslizar', 'Deslizar'],
            ] as const
          ).map(([k, rotulo]) => (
            <button key={k} type="button" aria-pressed={modo === k} onClick={() => setModo(k)} className="rounded-md px-3 py-1 text-xs font-medium text-muted-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-ring">
              {rotulo}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ângulo">
        {grupos.map((x) => (
          <button key={x.key} type="button" aria-pressed={x.key === g.key} onClick={() => (setChave(x.key), setPar({}))} className="rounded-full border border-border px-3 py-1 text-sm text-muted-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-ring">
            {x.name}
          </button>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-xl">
        {(
          [
            ['Antes', antes, (id: string) => setPar({ antes: id, depois: depois.id })],
            ['Depois', depois, (id: string) => setPar({ antes: antes.id, depois: id })],
          ] as const
        ).map(([rotulo, atual, muda]) => (
          <label key={rotulo} className="text-xs font-medium text-muted-foreground">
            {rotulo}
            <select value={atual.id} onChange={(e) => muda(e.target.value)} className={`${selectCls} mt-1`}>
              {g.photos.map((p, i) => (
                <option key={p.id} value={p.id} disabled={p.id === (rotulo === 'Antes' ? depois.id : antes.id)}>
                  {dayBR(p.takenOn)}
                  {g.photos.some((o, j) => j !== i && o.takenOn === p.takenOn) ? ` (foto ${i + 1})` : ''}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="mt-3 max-w-3xl">{modo === 'lado' ? <SideBySide before={antes} after={depois} name={g.name} /> : <Slider key={`${antes.id}-${depois.id}`} before={antes} after={depois} name={g.name} />}</div>
      <p className="mt-2 text-xs text-muted-foreground">{dias < 0 ? 'A foto de antes é mais nova que a de depois. Troque as datas para exportar.' : dias === 0 ? 'Fotos do mesmo dia.' : `${dias} ${dias === 1 ? 'dia' : 'dias'} entre as duas fotos.`}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3">
        {podeExportar ? (
          <a href={`/pacientes/${patientId}/antes-depois?antes=${antes.id}&depois=${depois.id}${marca ? '&marca=1' : ''}`} download className="btn-primary btn-sm">
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Exportar imagem
          </a>
        ) : (
          <button type="button" disabled className="btn-primary btn-sm">
            {canExport ? <Download className="h-3.5 w-3.5" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5" aria-hidden="true" />} Exportar imagem
          </button>
        )}
        {canExport ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={marca} onChange={(e) => setMarca(e.target.checked)} className="h-4 w-4 accent-primary" /> Com o nome da clínica
          </label>
        ) : (
          <p className="text-sm text-muted-foreground">Para exportar, o paciente precisa assinar a autorização de divulgação, logo abaixo.</p>
        )}
      </div>
    </Panel>
  );
}

function Foto({ p, alt, className = '' }: { p: BeforeAfterPhotoRow; alt: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return p.url ? <img src={p.url} alt={alt} draggable={false} className={`${className} object-cover`} /> : <span className={`${className} flex items-center justify-center bg-surface-alt text-xs text-muted-foreground`}>Foto indisponível</span>;
}

const Data = ({ rotulo, dia, className = '' }: { rotulo: string; dia: string; className?: string }) => (
  <span className={`rounded-md bg-black/60 px-2 py-0.5 text-xs font-medium text-white ${className}`}>
    {rotulo} · {dayBR(dia)}
  </span>
);

function SideBySide({ before, after, name }: { before: BeforeAfterPhotoRow; after: BeforeAfterPhotoRow; name: string }) {
  return (
    <div className="grid grid-cols-2 gap-1 overflow-hidden rounded-xl">
      {(
        [
          ['Antes', before],
          ['Depois', after],
        ] as const
      ).map(([rotulo, p]) => (
        <figure key={rotulo} className="relative aspect-[4/5]">
          <Foto p={p} alt={`${rotulo}, ${name}, ${dayBR(p.takenOn)}`} className="h-full w-full" />
          <figcaption className="absolute bottom-2 left-2">
            <Data rotulo={rotulo} dia={p.takenOn} />
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Uma foto por cima da outra, com a divisória arrastável (mouse, toque e setas). */
function Slider({ before, after, name }: { before: BeforeAfterPhotoRow; after: BeforeAfterPhotoRow; name: string }) {
  const [pos, setPos] = useState(50);
  return (
    <div className="relative mx-auto aspect-[4/5] max-w-md select-none overflow-hidden rounded-xl">
      <Foto p={after} alt={`Depois, ${name}, ${dayBR(after.takenOn)}`} className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <Foto p={before} alt={`Antes, ${name}, ${dayBR(before.takenOn)}`} className="h-full w-full" />
      </div>
      <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pos}%` }} aria-hidden="true">
        <span className="absolute left-1/2 top-1/2 h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40" />
      </span>
      <Data rotulo="Antes" dia={before.takenOn} className="pointer-events-none absolute bottom-2 left-2" />
      <Data rotulo="Depois" dia={after.takenOn} className="pointer-events-none absolute bottom-2 right-2" />
      <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label="Quanto da foto de antes aparece" className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0 focus-visible:opacity-20" />
    </div>
  );
}

// ─── Fotos novas ────────────────────────────────────────────────────────────

function NewPhotos({ patientId, data }: { patientId: string; data: BeforeAfterData }) {
  const router = useRouter();
  const [atendimento, setAtendimento] = useState(data.appointments[0]?.id ?? '');
  const escolhido = data.appointments.find((a) => a.id === atendimento);
  const [procedimento, setProcedimento] = useState<string | null>(null);
  const proc = procedimento ?? escolhido?.procedures[0] ?? '';
  const [celular, setCelular] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  // Para a transparência da câmera: a primeira foto do ângulo, que é a referência do antes.
  const anteriores = useMemo(() => new Map([...data.photos].sort((a, b) => b.takenOn.localeCompare(a.takenOn)).map((p) => [angleKey(p.angle, p.angleLabel), p.url])), [data.photos]);

  if (!data.storage) return <Panel title="Fotos novas"><p className="text-sm text-muted-foreground">O armazenamento de arquivos não está ligado.</p></Panel>;
  if (!data.appointments.length) return <Panel title="Fotos novas"><p className="text-sm text-muted-foreground">Cada foto pertence a um atendimento. Marque o atendimento deste paciente na agenda e volte aqui no dia.</p></Panel>;
  return (
    <Panel title="Fotos novas" description="Repita o mesmo ângulo, a mesma distância e a mesma luz das fotos anteriores.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <label className="text-sm font-medium">
          Atendimento
          <select value={atendimento} onChange={(e) => (setAtendimento(e.target.value), setProcedimento(null), setCelular(null))} className={`${selectCls} mt-1`}>
            {data.appointments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Procedimento
          <select value={proc} onChange={(e) => (setProcedimento(e.target.value), setCelular(null))} className={`${selectCls} mt-1`}>
            <option value="">Sem procedimento</option>
            {data.procedures.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-4">
        <AngleTiles
          previous={anteriores}
          onFile={async (angle, angleLabel, file) => {
            const r = await directUpload(
              file,
              (m) => startPhotoUpload(patientId, m),
              (m) => finishPhotoUpload(patientId, { ...m, angle, angleLabel, appointmentId: atendimento, procedureId: proc || null }),
            );
            if (!r.ok) return r.message;
            router.refresh();
            return null;
          }}
        />
      </div>
      <div className="mt-4 border-t border-border pt-3">
        {celular ? (
          <div className="space-y-2">
            <p className="text-sm">Leia o QR code com o celular da clínica. Ele vale por 15 minutos e só sobe fotos deste atendimento.</p>
            <ShareLink url={celular} text="Fotos do atendimento:" qrOpen />
            <button type="button" onClick={() => router.refresh()} className="btn-outline btn-sm">
              Já enviei, mostrar as fotos
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setErro('');
                const r = await createPhotoSession(patientId, atendimento, proc || null);
                if (r.ok) setCelular(r.url);
                else setErro(r.message);
              })
            }
            className="btn-outline btn-sm"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" /> Tirar com o celular
          </button>
        )}
        <ErrorText>{erro}</ErrorText>
      </div>
    </Panel>
  );
}

// ─── Autorizações ───────────────────────────────────────────────────────────

const TOM: Record<ConsentState, 'gray' | 'amber' | 'green' | 'red'> = { NONE: 'gray', WAITING: 'amber', SIGNED: 'green', REFUSED: 'red', EXPIRED: 'gray', REVOKED: 'red' };

function Consents({ patientId, consents, phone }: { patientId: string; consents: ConsentRow[]; phone: string }) {
  const [link, setLink] = useState<{ kind: string; url: string } | null>(null);
  const [retirar, setRetirar] = useState<ConsentRow | null>(null);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <Panel title="Autorização de uso de imagem" description="São dois documentos separados. Sem o de divulgação, as fotos ficam só no prontuário.">
      <ul className="divide-y divide-border">
        {consents.map((c) => (
          <li key={c.kind} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{CONSENT_LABEL[c.kind]}</span>
              <Badge tone={TOM[c.state]}>{CONSENT_STATE_LABEL[c.state]}</Badge>
              {c.state === 'SIGNED' && c.signedAt && <span className="text-xs text-muted-foreground">em {instantDateBR(c.signedAt)}</span>}
              <span className="ml-auto flex flex-wrap gap-1.5">
                {c.documentId && (
                  <a href={`/pacientes/${patientId}/documentos/${c.documentId}`} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">
                    Ver documento
                  </a>
                )}
                {c.state === 'SIGNED' ? (
                  <button type="button" onClick={() => setRetirar(c)} className="btn-ghost btn-sm text-destructive">
                    Paciente retirou
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      if (c.url) return setLink({ kind: c.kind, url: c.url });
                      start(async () => {
                        setErro('');
                        const r = await requestImageConsent(patientId, c.kind);
                        if (r.ok) setLink({ kind: c.kind, url: r.url });
                        else setErro(r.message);
                      });
                    }}
                    className="btn-outline btn-sm"
                  >
                    {c.url ? 'Mostrar o link' : 'Pedir assinatura'}
                  </button>
                )}
              </span>
            </div>
            {link?.kind === c.kind && c.state !== 'SIGNED' && (
              <div className="mt-2">
                <ShareLink url={link.url} phone={phone} text="Olá! Segue a autorização de uso de imagem para você ler e assinar:" qrOpen />
              </div>
            )}
          </li>
        ))}
      </ul>
      <ErrorText>{erro}</ErrorText>
      <ConfirmDialog
        open={retirar !== null}
        onOpenChange={(v) => !v && setRetirar(null)}
        title="O paciente retirou a autorização?"
        description={retirar ? `A autorização de ${CONSENT_LABEL[retirar.kind].toLowerCase()} deixa de valer agora.${retirar.kind === 'DISCLOSURE' ? ' A exportação fica bloqueada, e a clínica deve apagar o que publicou.' : ''} Para voltar, o paciente assina de novo.` : ''}
        confirmLabel="Registrar"
        pendingLabel="Registrando…"
        pending={pending}
        error={erro}
        onConfirm={() =>
          start(async () => {
            setErro('');
            const r = await revokeImageConsent(patientId, retirar!.id!);
            if (r.ok) setRetirar(null);
            else setErro(r.message);
          })
        }
      />
    </Panel>
  );
}

// ─── Todas as fotos ─────────────────────────────────────────────────────────

function Gallery({ data }: { data: BeforeAfterData }) {
  const router = useRouter();
  const [proc, setProc] = useState('');
  const [apagar, setApagar] = useState<BeforeAfterPhotoRow | null>(null);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const nomes = new Map(data.procedures.map((p) => [p.id, p.name]));
  if (!data.photos.length) return null;
  const usados = data.procedures.filter((p) => data.photos.some((f) => f.procedureId === p.id));
  const fotos = proc ? data.photos.filter((f) => f.procedureId === proc) : data.photos;
  const dias = [...new Set(fotos.map((f) => f.takenOn))];
  return (
    <Panel
      title="Todas as fotos"
      action={
        usados.length > 1 && (
          <select aria-label="Filtrar por procedimento" value={proc} onChange={(e) => setProc(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-sm">
            <option value="">Todos os procedimentos</option>
            {usados.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )
      }
    >
      <div className="space-y-5">
        {dias.map((dia) => (
          <div key={dia}>
            <h3 className="text-sm font-medium tabular-nums">{dayBR(dia)}</h3>
            <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {fotos
                .filter((f) => f.takenOn === dia)
                .map((f) => (
                  <li key={f.id} className="overflow-hidden rounded-xl border border-border">
                    <a href={f.url ?? undefined} target="_blank" rel="noreferrer" className="block aspect-[4/5]">
                      <Foto p={f} alt={`${angleName(f.angle, f.angleLabel)}, ${dayBR(f.takenOn)}`} className="h-full w-full" />
                    </a>
                    <div className="flex items-start gap-1 p-2 text-xs">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{angleName(f.angle, f.angleLabel)}</span>
                        {f.procedureId && <span className="block truncate text-muted-foreground">{nomes.get(f.procedureId)}</span>}
                      </span>
                      <button type="button" onClick={() => (setErro(''), setApagar(f))} aria-label={`Apagar a foto ${angleName(f.angle, f.angleLabel)} de ${dayBR(f.takenOn)}`} className="rounded p-1 text-muted-foreground hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={apagar !== null}
        onOpenChange={(v) => !v && setApagar(null)}
        title="Apagar esta foto?"
        description="Ela sai do prontuário e não dá para recuperar."
        confirmLabel="Apagar"
        pendingLabel="Apagando…"
        pending={pending}
        error={erro}
        onConfirm={() =>
          start(async () => {
            const r = await deleteFileAction(apagar!.fileId);
            if (!r.ok) return setErro(r.message);
            setApagar(null);
            router.refresh();
          })
        }
      />
    </Panel>
  );
}
