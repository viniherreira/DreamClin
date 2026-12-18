'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Layers, Trash2 } from 'lucide-react';
import { useTransition } from '@/components/use-transition';
import { Badge, ErrorText, Field, inputCls, Modal } from '@/components/fin/ui';
import { DateField } from '@/components/ui/date-field';
import { dayBR } from '@/lib/financeiro/dates';
import { PACKAGE_STATE_LABEL, type PackageState } from '@/lib/packages';
import { clinicToday, wallDateBR } from '@/lib/tz';
import { addManualSession, removeManualSession, updatePackageExpiry } from '../package-actions';
import type { PackageRow } from '../package-data';

const TOM: Record<PackageState, 'blue' | 'amber' | 'red' | 'green' | 'gray'> = { ACTIVE: 'blue', EXPIRING: 'amber', EXPIRED: 'red', DONE: 'green', CANCELLED: 'gray' };
const SITUACAO: Record<string, string> = { ATTENDED: 'Feita', MISSED: 'Faltou', SCHEDULED: 'Marcada', CONFIRMED: 'Confirmada', RESCHEDULED: 'Remarcada' };

/**
 * Pacotes de sessões do paciente. As sessões saem da agenda: atender gasta uma,
 * desfazer devolve. Aqui a clínica só lança o que foi feito por fora e muda a
 * validade.
 */
export function PackageSection({ patientId, packages, canChange }: { patientId: string; packages: PackageRow[]; canChange: boolean }) {
  const [lancar, setLancar] = useState<PackageRow | null>(null);
  const [validade, setValidade] = useState<PackageRow | null>(null);
  if (!packages.length) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center">
        <Layers className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium">Nenhum pacote ainda</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">No orçamento, marque &quot;Vender como pacote de sessões&quot; no procedimento. Quando o paciente aprovar, o pacote aparece aqui.</p>
      </div>
    );
  }
  return (
    <section aria-label="Pacotes de sessões" className="space-y-4">
      {packages.map((p) => (
        <PackageCard key={p.id} p={p} patientId={patientId} canChange={canChange} onLaunch={() => setLancar(p)} onExpiry={() => setValidade(p)} />
      ))}
      {lancar && <ManualSessionDialog p={lancar} onClose={() => setLancar(null)} />}
      {validade && <ExpiryDialog p={validade} onClose={() => setValidade(null)} />}
    </section>
  );
}

function PackageCard({ p, patientId, canChange, onLaunch, onExpiry }: { p: PackageRow; patientId: string; canChange: boolean; onLaunch: () => void; onExpiry: () => void }) {
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const tira = (id: string) =>
    start(async () => {
      setErro('');
      const r = await removeManualSession(id);
      if (!r.ok) setErro(r.message);
    });
  const largura = (n: number) => `${Math.min(100, (n / p.sessions) * 100)}%`;
  const aberto = p.state !== 'DONE';
  return (
    <article aria-labelledby={`pac-${p.id}`} className="rounded-2xl border border-border bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`pac-${p.id}`} className="min-w-0 font-semibold">
          {p.name}
        </h3>
        <Badge tone={TOM[p.state]}>{PACKAGE_STATE_LABEL[p.state]}</Badge>
        {p.quoteLabel && <span className="text-xs text-muted-foreground">{p.quoteLabel}</span>}
      </div>

      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-surface-alt" role="img" aria-label={`${p.done} feitas, ${p.scheduled} marcadas, ${p.free} livres, de ${p.sessions}`}>
        <span className="h-full bg-primary" style={{ width: largura(p.done) }} />
        <span className="h-full bg-primary/35" style={{ width: largura(p.scheduled) }} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <Dado rotulo="Compradas" valor={p.sessions} />
        <Dado rotulo="Feitas" valor={p.done} nota={p.missed ? `${p.missed} por falta` : undefined} />
        <Dado rotulo="Marcadas" valor={p.scheduled} />
        <Dado rotulo="Faltam" valor={p.remaining} />
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        Comprado em {dayBR(p.boughtOn)}. {p.expiresOn ? `Vale até ${dayBR(p.expiresOn)}.` : 'Sem validade.'} {p.missConsumes ? 'Falta gasta sessão.' : 'Falta não gasta sessão.'}
        {aberto && p.state !== 'EXPIRED' && p.free > 0 && p.suggested && ` Próxima sugerida: ${dayBR(p.suggested)}.`}
      </p>

      {(p.history.length > 0 || p.manual.length > 0) && (
        <details className="mt-3">
          <summary className="w-fit cursor-pointer rounded text-sm font-medium text-primary focus-visible:outline-2 focus-visible:outline-ring">Ver sessões</summary>
          <ul className="mt-2 divide-y divide-border text-sm">
            {p.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 py-2">
                <span className="tabular-nums">{wallDateBR(h.at)}</span>
                <span className="text-muted-foreground">{h.professional}</span>
                <span className="ml-auto text-muted-foreground">
                  {h.quantity > 1 && `${h.quantity} sessões · `}
                  {SITUACAO[h.status] ?? h.status}
                </span>
              </li>
            ))}
            {p.manual.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-3 py-2">
                <span className="tabular-nums">{dayBR(m.day)}</span>
                <span className="min-w-0 text-muted-foreground">
                  Lançada à mão{m.quantity > 1 ? ` (${m.quantity} sessões)` : ''}
                  {m.note && `: ${m.note}`}
                </span>
                {canChange && (
                  <button type="button" disabled={pending} onClick={() => tira(m.id)} aria-label={`Tirar a sessão lançada em ${dayBR(m.day)}`} className="ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-surface-alt hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ErrorText>{erro}</ErrorText>
      {aberto && (
        <div className="mt-3 flex flex-wrap gap-2">
          {p.free > 0 && p.state !== 'EXPIRED' && (
            <Link href={`/agenda?novo=1&paciente=${patientId}`} className="btn-primary btn-sm">
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" /> Marcar sessão
            </Link>
          )}
          {canChange && (
            <>
              {p.free > 0 && (
                <button type="button" onClick={onLaunch} className="btn-outline btn-sm">
                  Lançar sessão feita
                </button>
              )}
              <button type="button" onClick={onExpiry} className="btn-ghost btn-sm">
                Mudar validade
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

function Dado({ rotulo, valor, nota }: { rotulo: string; valor: number; nota?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="text-lg font-semibold tabular-nums">
        {valor}
        {nota && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{nota}</span>}
      </dd>
    </div>
  );
}

function useSalvar(onClose: () => void) {
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const salvar = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      setErro('');
      const r = await fn();
      if (r.ok) onClose();
      else setErro(r.message);
    });
  return { erro, pending, salvar };
}

function ManualSessionDialog({ p, onClose }: { p: PackageRow; onClose: () => void }) {
  const [dia, setDia] = useState(clinicToday());
  const [quantas, setQuantas] = useState(1);
  const [nota, setNota] = useState('');
  const { erro, pending, salvar } = useSalvar(onClose);
  return (
    <Modal open onOpenChange={(v) => !v && onClose()} title="Lançar sessão feita" description={`${p.name}. Use para sessões feitas fora da agenda ou antes do DreamClin.`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          salvar(() => addManualSession(p.id, { doneOn: dia, quantity: quantas, note: nota }));
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Data">{(id) => <DateField id={id} value={dia} onChange={setDia} className={inputCls} />}</Field>
          <Field label="Quantas sessões" hint={`Livres: ${p.free}`}>
            {(id) => <input id={id} type="number" min={1} max={p.free} value={quantas} onChange={(e) => setQuantas(Math.max(1, Number(e.target.value) || 1))} className={inputCls} />}
          </Field>
        </div>
        <Field label="Observação (opcional)">{(id) => <input id={id} value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} className={inputCls} />}</Field>
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-outline btn-md">
            Cancelar
          </button>
          <button type="submit" disabled={pending} className="btn-primary btn-md">
            {pending ? 'Salvando…' : 'Lançar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ExpiryDialog({ p, onClose }: { p: PackageRow; onClose: () => void }) {
  const [dia, setDia] = useState(p.expiresOn ?? '');
  const { erro, pending, salvar } = useSalvar(onClose);
  return (
    <Modal open onOpenChange={(v) => !v && onClose()} title="Mudar a validade" description={p.name}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          salvar(() => updatePackageExpiry(p.id, dia || null));
        }}
      >
        <Field label="Vale até" hint="Em branco, o pacote não vence.">
          {(id) => <DateField id={id} value={dia} onChange={setDia} className={inputCls} />}
        </Field>
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-outline btn-md">
            Cancelar
          </button>
          <button type="submit" disabled={pending} className="btn-primary btn-md">
            {pending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
