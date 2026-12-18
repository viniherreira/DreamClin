'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MessageCircle, Wallet } from 'lucide-react';
import { patientDebtDetail, sendCollectionAction } from '@/app/(app)/financeiro/debt-actions';
import { ErrorText, Modal } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import type { DebtBadge as Badge } from '@/lib/financeiro/debt-block';
import { dayBR } from '@/lib/financeiro/dates';
import { formatCents } from '@/lib/financeiro/money';

type Detail = NonNullable<Awaited<ReturnType<typeof patientDebtDetail>>>;

const TOM: Record<Badge['tone'], string> = {
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-900',
  amber: 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-900',
  red: 'bg-red-50 text-red-800 ring-red-200 dark:bg-red-950/50 dark:text-red-200 dark:ring-red-900',
};

/** Selo da situação financeira. Clicar mostra as contas em aberto e deixa cobrar pelo WhatsApp. */
export function DebtBadge({ patientId, patientName, badge }: { patientId: string; patientName: string; badge: Badge }) {
  const [aberto, setAberto] = useState(false);
  const [d, setD] = useState<Detail | null | undefined>(undefined);

  const abrir = () => {
    setAberto(true);
    setD(undefined);
    void patientDebtDetail(patientId).then(setD, () => setD(null));
  };

  return (
    <>
      <button type="button" onClick={abrir} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${TOM[badge.tone]}`}>
        <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
        {badge.label}
        <span className="sr-only">. Ver as contas</span>
      </button>
      <Modal open={aberto} onOpenChange={setAberto} title="Situação financeira" description={patientName}>
        {d === undefined ? <p className="text-sm text-muted-foreground">Carregando…</p> : d === null ? <p className="text-sm text-muted-foreground">Não foi possível abrir as contas deste paciente.</p> : <DebtDetail patientId={patientId} data={d} />}
      </Modal>
    </>
  );
}

export function DebtDetail({ patientId, data }: { patientId: string; data: Detail }) {
  const { titles, canCollect, collection } = data;
  const [escolhida, setEscolhida] = useState(titles[0]?.id ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pending, start] = useTransition();
  if (!titles.length) return <p className="text-sm text-muted-foreground">Nenhuma conta em aberto.</p>;

  const t = titles.find((x) => x.id === escolhida) ?? titles[0];
  const total = titles.reduce((s, x) => s + x.openCents, 0);
  const aprovado = t.daysLate > 0 ? collection.overdue : collection.reminder;
  const impedimento = collection.problem ?? (aprovado ? null : 'Aguardando a Meta: o modelo desta mensagem ainda não foi aprovado.');
  const enviar = () =>
    start(async () => {
      setMsg(null);
      const r = await sendCollectionAction(t.id);
      setMsg(r.ok ? { ok: true, texto: 'Cobrança enviada pelo WhatsApp.' } : { ok: false, texto: r.message });
    });

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-sm">
          Em aberto: <strong className="tabular-nums">{formatCents(total)}</strong>
        </legend>
        <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {titles.map((x) => (
            <li key={x.id}>
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-surface-alt/50">
                {canCollect && <input type="radio" name="conta" checked={x.id === t.id} onChange={() => (setEscolhida(x.id), setMsg(null))} className="mt-1 h-4 w-4" />}
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium">{x.description}</span>
                  <span className={`text-xs ${x.daysLate ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>
                    {x.daysLate ? `Venceu em ${dayBR(x.dueDate)}, há ${x.daysLate} ${x.daysLate === 1 ? 'dia' : 'dias'}` : `Vence em ${dayBR(x.dueDate)}`}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatCents(x.openCents)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {canCollect && (
          <button type="button" onClick={enviar} disabled={pending || Boolean(impedimento) || msg?.ok} className="btn-primary btn-md">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {pending ? 'Enviando…' : 'Enviar cobrança pelo WhatsApp'}
          </button>
        )}
        <Link href={`/pacientes/${patientId}?aba=financeiro`} className="btn-outline btn-md">
          Abrir o financeiro
        </Link>
      </div>
      {canCollect && impedimento && <p className="text-sm text-muted-foreground">{impedimento}</p>}
      {msg?.ok && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {msg.texto}
        </p>
      )}
      {msg && !msg.ok && <ErrorText>{msg.texto}</ErrorText>}
    </div>
  );
}
