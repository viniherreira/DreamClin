'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { ErrorText, inputBaseCls, Panel } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { DEFAULT_RESENDS, MAX_RESENDS, RESEND_LIMITS, type ResendRule, type ResendWhen } from '@/lib/confirmation-resend';
import { saveResendRules, type ResendSettings } from '../followup-actions';

/** Reenviar a confirmação a quem não respondeu: de nenhum a três reenvios. */
export function ResendPanel({ settings }: { settings: ResendSettings }) {
  const router = useRouter();
  const id = useId();
  const [regras, setRegras] = useState<{ when: ResendWhen; hours: string }[]>(settings.rules.map((r) => ({ when: r.when, hours: String(r.hours) })));
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const muda = (i: number, patch: Partial<{ when: ResendWhen; hours: string }>) => setRegras(regras.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const nova = (): ResendRule => DEFAULT_RESENDS.find((d) => !regras.some((r) => r.when === d.when)) ?? { when: 'BEFORE', hours: 24 };

  return (
    <Panel
      title="Reenviar a quem não respondeu"
      description="Manda o lembrete de novo, com os mesmos botões, para quem ainda não confirmou. Para assim que o paciente responde, ou quando a consulta é confirmada, cancelada ou remarcada."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setErro('');
          setMsg('');
          start(async () => {
            const r = await saveResendRules(regras.map((x) => ({ when: x.when, hours: Number(x.hours) })));
            if (!r.ok) return setErro(r.message);
            setMsg(regras.length ? 'Reenvio salvo.' : 'Reenvio desligado.');
            router.refresh();
          });
        }}
      >
        {regras.length === 0 ? (
          <p className="text-sm text-muted-foreground">Desligado. O paciente recebe só as mensagens de cima.</p>
        ) : (
          <ol className="space-y-2">
            {regras.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-20 font-medium">{i + 1}º reenvio</span>
                <label className="sr-only" htmlFor={`${id}-h${i}`}>
                  Horas do {i + 1}º reenvio
                </label>
                <input
                  id={`${id}-h${i}`}
                  type="number"
                  required
                  min={RESEND_LIMITS[r.when].min}
                  max={RESEND_LIMITS[r.when].max}
                  value={r.hours}
                  onChange={(e) => muda(i, { hours: e.target.value })}
                  className={`${inputBaseCls} w-20`}
                />
                <label className="sr-only" htmlFor={`${id}-q${i}`}>
                  Quando sai o {i + 1}º reenvio
                </label>
                <select id={`${id}-q${i}`} value={r.when} onChange={(e) => muda(i, { when: e.target.value as ResendWhen })} className={`${inputBaseCls} w-auto`}>
                  <option value="AFTER">horas depois da mensagem</option>
                  <option value="BEFORE">horas antes da consulta</option>
                </select>
                <button type="button" onClick={() => setRegras(regras.filter((_, j) => j !== i))} className="btn-ghost btn-sm" aria-label={`Tirar o ${i + 1}º reenvio`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        )}
        {regras.length < MAX_RESENDS && (
          <button
            type="button"
            onClick={() => {
              const n = nova();
              setRegras([...regras, { when: n.when, hours: String(n.hours) }]);
            }}
            className="btn-outline btn-sm"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar reenvio
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          Sai das 8h às 20h: o que cairia à noite espera as 8h. Vale também para o agendamento online. A Meta cobra cada reenvio como qualquer lembrete.
        </p>
        {regras.length > 0 && !settings.reminderOn && <p className="text-sm text-warning">O lembrete antes da consulta está desligado. Ligue acima para o reenvio funcionar.</p>}
        {regras.length > 0 && settings.waiting === 'NO_WHATSAPP' && <p className="text-sm text-warning">Conecte o WhatsApp oficial da clínica. Sem ele, nenhum reenvio sai.</p>}
        {regras.length > 0 && settings.waiting === 'META' && <p className="text-sm text-warning">Aguardando a Meta: os reenvios começam quando ela aprovar o texto do lembrete.</p>}
        <ErrorText>{erro}</ErrorText>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending} className="btn-primary btn-md">
            {pending ? 'Salvando…' : 'Salvar reenvio'}
          </button>
          <span role="status" className="text-sm text-muted-foreground">
            {msg}
          </span>
        </div>
      </form>
    </Panel>
  );
}
