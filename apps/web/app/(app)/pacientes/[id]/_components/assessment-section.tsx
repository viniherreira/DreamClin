'use client';

import { useState } from 'react';
import { AlertTriangle, ClipboardPlus } from 'lucide-react';
import { ErrorText, Field, inputCls } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { CONTRAINDICATIONS, GLOGAU, glogauLabel, INTEREST_AREAS, PHOTOTYPES, phototypeLabel, SKIN_TYPES, skinTypeLabel, type ContraindicationKey, type Contraindications } from '@/lib/aesthetic';
import { saveAssessment } from '../aesthetic-actions';
import type { AssessmentRow } from '../aesthetic-data';

const areaCls = `${inputCls} !h-auto resize-y py-2`;
const alternar = (lista: string[], v: string) => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);

/** Ficha de avaliação estética: a última em destaque e as anteriores embaixo. */
export function AssessmentSection({ patientId, assessments, professionals, startOpen = false }: { patientId: string; assessments: AssessmentRow[]; professionals: { id: string; name: string }[]; startOpen?: boolean }) {
  const [editando, setEditando] = useState(startOpen);
  const [ultima, ...anteriores] = assessments;
  if (editando) return <AssessmentForm patientId={patientId} base={ultima} professionals={professionals} onClose={() => setEditando(false)} />;
  return (
    <section aria-labelledby="avaliacao-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="avaliacao-titulo" className="mr-auto text-sm font-semibold">
          Ficha de avaliação
        </h2>
        <button type="button" onClick={() => setEditando(true)} className="btn-primary btn-sm">
          <ClipboardPlus className="h-3.5 w-3.5" aria-hidden="true" /> Nova avaliação
        </button>
      </div>
      {!ultima ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-12 text-center text-sm">
          <p className="font-medium">Nenhuma avaliação ainda</p>
          <p className="mx-auto mt-1 max-w-md text-muted-foreground">Registre a queixa, o tipo de pele e as contraindicações. O que for de risco aparece no topo da ficha e na agenda.</p>
        </div>
      ) : (
        <>
          <article className="rounded-2xl border border-border bg-surface p-4 shadow-card">
            <p className="mb-3 text-sm">
              <span className="font-semibold">{ultima.at}</span>
              <span className="text-muted-foreground">
                {ultima.professional && ` · ${ultima.professional}`} · a mais recente
              </span>
            </p>
            <AssessmentBody a={ultima} />
          </article>
          {anteriores.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground">Avaliações anteriores</h3>
              {anteriores.map((a) => (
                <details key={a.id} className="rounded-2xl border border-border bg-surface">
                  <summary className="cursor-pointer rounded-2xl px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
                    {a.at}
                    {a.professional && <span className="font-normal text-muted-foreground"> · {a.professional}</span>}
                  </summary>
                  <div className="border-t border-border p-4">
                    <AssessmentBody a={a} />
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function AssessmentBody({ a }: { a: AssessmentRow }) {
  const contra = CONTRAINDICATIONS.filter((c) => a.contraindications[c.key] !== undefined);
  const linhas: [string, string | null][] = [
    ['Queixa principal', a.complaint],
    ['O que deseja', a.goal],
    ['Fototipo', a.phototype ? `${phototypeLabel(a.phototype)}: ${PHOTOTYPES[a.phototype - 1].hint.toLowerCase()}` : null],
    ['Tipo de pele', skinTypeLabel(a.skinType)],
    ['Glogau', a.glogau ? `${glogauLabel(a.glogau)}: ${GLOGAU[a.glogau - 1].hint.toLowerCase()}` : null],
    ['Áreas de interesse', a.areas.join(', ') || null],
    ['Observações', a.notes],
  ];
  return (
    <div className="space-y-4">
      {contra.length > 0 ? (
        <ul className="space-y-1 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-300" aria-label="Contraindicações">
          {contra.map((c) => (
            <li key={c.key} className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong className="font-semibold">{c.label}</strong>
                {a.contraindications[c.key] && `: ${a.contraindications[c.key]}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nenhuma contraindicação marcada.</p>
      )}
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {linhas.map(([k, v]) =>
          v ? (
            <div key={k} className={v.length > 80 ? 'sm:col-span-2' : ''}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="whitespace-pre-wrap text-sm">{v}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  );
}

function Opcoes<T extends string | number>({ legend, options, value, onChange }: { legend: string; options: readonly { value: T; label: string; hint?: string }[]; value: T | null; onChange: (v: T | null) => void }) {
  const dica = options.find((o) => o.value === value)?.hint;
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            title={o.hint}
            onClick={() => onChange(value === o.value ? null : o.value)}
            className={`min-w-10 rounded-lg border px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${value === o.value ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border hover:border-primary'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {options.some((o) => o.hint) && <p className="mt-1 min-h-4 text-xs text-muted-foreground">{dica}</p>}
    </fieldset>
  );
}

function AssessmentForm({ patientId, base, professionals, onClose }: { patientId: string; base?: AssessmentRow; professionals: { id: string; name: string }[]; onClose: () => void }) {
  // Começa do que já se sabe do paciente; a queixa e a observação são deste dia.
  const [complaint, setComplaint] = useState('');
  const [goal, setGoal] = useState('');
  const [phototype, setPhototype] = useState<number | null>(base?.phototype ?? null);
  const [skinType, setSkinType] = useState<string | null>(base?.skinType ?? null);
  const [glogau, setGlogau] = useState<number | null>(base?.glogau ?? null);
  const [areas, setAreas] = useState<string[]>(base?.areas ?? []);
  const [contra, setContra] = useState<Contraindications>(base?.contraindications ?? {});
  const [notes, setNotes] = useState('');
  const [professionalId, setProfessionalId] = useState(professionals.length === 1 ? professionals[0].id : '');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();

  const marcar = (key: ContraindicationKey, on: boolean) =>
    setContra((c) => {
      const novo = { ...c };
      if (on) novo[key] = '';
      else delete novo[key];
      return novo;
    });

  return (
    <form
      className="space-y-6 rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setErro('');
          const r = await saveAssessment(patientId, { professionalId, complaint, goal, phototype, skinType, glogau, areas, contraindications: contra as Record<string, string>, notes });
          if (r.ok) onClose();
          else setErro(r.message);
        });
      }}
    >
      <div>
        <h2 className="text-base font-semibold">Nova avaliação</h2>
        {base && <p className="mt-0.5 text-sm text-muted-foreground">Pele, áreas e contraindicações vieram da avaliação de {base.at}. Confira com o paciente. A anterior continua guardada.</p>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Queixa principal">{(id) => <textarea id={id} rows={3} value={complaint} onChange={(e) => setComplaint(e.target.value)} maxLength={1000} placeholder="O que incomoda o paciente, nas palavras dele" className={areaCls} />}</Field>
        <Field label="O que deseja">{(id) => <textarea id={id} rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={1000} placeholder="O resultado que ele espera" className={areaCls} />}</Field>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Contraindicações</legend>
        <p className="mb-2 text-xs text-muted-foreground">O que for marcado vira alerta no topo da ficha e na janela do agendamento.</p>
        <ul className="grid gap-2 md:grid-cols-2">
          {CONTRAINDICATIONS.map((c) => {
            const on = contra[c.key] !== undefined;
            return (
              <li key={c.key} className={`rounded-xl border p-3 ${on ? 'border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30' : 'border-border'}`}>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={on} onChange={(e) => marcar(c.key, e.target.checked)} /> {c.label}
                </label>
                {on && <input aria-label={`Observação de ${c.label}`} value={contra[c.key]} onChange={(e) => setContra((x) => ({ ...x, [c.key]: e.target.value }))} maxLength={200} placeholder="Observação" className={`${inputCls} mt-2`} />}
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div className="grid gap-5 md:grid-cols-2">
        <Opcoes<number> legend="Fototipo (Fitzpatrick)" options={PHOTOTYPES} value={phototype} onChange={setPhototype} />
        <Opcoes<number> legend="Envelhecimento da pele (Glogau)" options={GLOGAU} value={glogau} onChange={setGlogau} />
        <Opcoes<string> legend="Tipo de pele" options={Object.entries(SKIN_TYPES).map(([value, label]) => ({ value, label }))} value={skinType} onChange={setSkinType} />
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Áreas de interesse</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {INTEREST_AREAS.map((a) => {
            const on = areas.includes(a);
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => setAreas((l) => alternar(l, a))} className={`rounded-full border px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${on ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border hover:border-primary'}`}>
                {a}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Observações">{(id) => <textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} className={areaCls} />}</Field>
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
      <ErrorText>{erro}</ErrorText>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-ghost btn-md">
          Cancelar
        </button>
        <button type="submit" disabled={pending} className="btn-primary btn-md">
          {pending ? 'Salvando...' : 'Salvar avaliação'}
        </button>
      </div>
    </form>
  );
}
