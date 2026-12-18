'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { patientPendencyAction, requestBookingRelease, type PatientPendency } from '@/app/(app)/financeiro/debt-actions';
import { useTransition } from '@/components/use-transition';

/**
 * Aviso de pendência na janela de agendar: aparece ao escolher o paciente. O
 * servidor confere tudo de novo ao salvar; aqui é só para a pessoa saber antes.
 */
export function PendencyNotice({ patientId }: { patientId: string | null }) {
  const [p, setP] = useState<PatientPendency | null>(null);
  const atual = useRef<string | null>(null);

  useEffect(() => {
    atual.current = patientId;
    setP(null);
    if (!patientId) return;
    void patientPendencyAction(patientId).then(
      (r) => atual.current === patientId && setP(r),
      () => undefined,
    );
  }, [patientId]);

  // Quem pediu a liberação fica esperando a resposta aqui mesmo.
  const esperando = p?.need === 'RELEASE' && p.release?.status === 'PENDING';
  useEffect(() => {
    if (!esperando || !patientId) return;
    const t = setInterval(() => {
      void patientPendencyAction(patientId).then(
        (r) => atual.current === patientId && setP(r),
        () => undefined,
      );
    }, 5000);
    return () => clearInterval(t);
  }, [esperando, patientId]);

  if (!p || !patientId || p.need === 'NOTHING') return null;
  return <PendencyBox key={patientId} data={p} onAsk={() => requestBookingRelease(patientId)} onAsked={(id) => setP({ ...p, release: { id, status: 'PENDING' } })} />;
}

export function PendencyBox({ data, onAsk, onAsked }: { data: PatientPendency; onAsk: () => Promise<{ ok: true; data: { id: string } } | { ok: false; message: string }>; onAsked: (id: string) => void }) {
  const [ok, setOk] = useState(false);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const liberado = data.need === 'RELEASE' && data.release?.status === 'APPROVED';
  const pedir = () =>
    start(async () => {
      setErro('');
      const r = await onAsk();
      if (r.ok) onAsked(r.data.id);
      else setErro(r.message);
    });

  return (
    <div role="status" className={`rounded-lg border px-3 py-3 text-sm ${liberado ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200' : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100'}`}>
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        Este paciente tem pendência com a clínica
      </p>
      {data.items.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-8">
          {data.items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="mt-2 pl-6">
        {data.need === 'CONFIRM' && (
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
            <input type="checkbox" name="pendencyOk" value="1" checked={ok} onChange={(e) => setOk(e.target.checked)} className="h-4 w-4 rounded accent-primary" />
            Agendar mesmo assim
          </label>
        )}
        {data.need === 'BLOCKED' && <p>A regra da clínica não deixa agendar enquanto isso não for resolvido.</p>}
        {data.need === 'RELEASE' &&
          (liberado ? (
            <p>Liberado. Já pode agendar.</p>
          ) : data.release?.status === 'PENDING' ? (
            <p>Pedido enviado. Um dono ou administrador libera em Financeiro, Liberações. Esta janela avisa quando a resposta chegar.</p>
          ) : (
            <>
              {data.release?.status === 'DENIED' && <p className="mb-2">O pedido foi negado.</p>}
              <button type="button" onClick={pedir} disabled={pending} className="btn-outline btn-sm">
                {pending ? 'Pedindo…' : data.release ? 'Pedir de novo' : 'Pedir liberação'}
              </button>
            </>
          ))}
      </div>
      {erro && (
        <p role="alert" className="mt-2 pl-6 text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
