'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ErrorText, Field, inputBaseCls, Panel, Toggle } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { REVIEW_AFTER_HOURS, REVIEW_EVERY_MONTHS } from '@/lib/review-invites';
import { saveReviewSettings, type ReviewSettings } from '../followup-actions';

/** Convite para avaliar no Google: o link de cada unidade e quando o convite sai. */
export function ReviewPanel({ settings }: { settings: ReviewSettings }) {
  const router = useRouter();
  const [links, setLinks] = useState(settings.units.map((u) => ({ id: u.id, url: u.url ?? '' })));
  const [on, setOn] = useState(settings.on);
  const [horas, setHoras] = useState(String(settings.afterHours));
  const [meses, setMeses] = useState(String(settings.everyMonths));
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const varias = settings.units.length > 1;

  return (
    <Panel title="Avaliação no Google" description="Convida quem foi atendido a avaliar a clínica no Google, pelo WhatsApp. Também dá para pedir na janela do agendamento, em Pedir avaliação.">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          setErro('');
          setMsg('');
          start(async () => {
            const r = await saveReviewSettings({ links, on, afterHours: Number(horas), everyMonths: Number(meses) });
            if (!r.ok) return setErro(r.message);
            setMsg('Salvo.');
            router.refresh();
          });
        }}
      >
        <div className="space-y-3">
          {settings.units.map((u) => (
            <Field key={u.id} label={varias ? `Link para avaliar no Google: ${u.name}` : 'Link para avaliar no Google'}>
              {(id) => (
                <input
                  id={id}
                  type="text"
                  inputMode="url"
                  maxLength={500}
                  placeholder="https://g.page/r/…/review"
                  value={links.find((l) => l.id === u.id)?.url ?? ''}
                  onChange={(e) => setLinks(links.map((l) => (l.id === u.id ? { ...l, url: e.target.value } : l)))}
                  className={`${inputBaseCls} w-full`}
                />
              )}
            </Field>
          ))}
          <details className="text-sm">
            <summary className="cursor-pointer text-primary underline-offset-2 hover:underline">Onde pego este link?</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Entre no Google com a conta que cuida do Perfil da Empresa da clínica.</li>
              <li>Pesquise o nome da clínica. O painel da empresa aparece em cima dos resultados.</li>
              <li>Clique em Pedir avaliações (às vezes dentro de Ler avaliações).</li>
              <li>Copie o link e cole aqui.{varias && ' Cada unidade com perfil próprio tem o seu.'}</li>
            </ol>
          </details>
        </div>

        <div className="border-t border-border pt-2">
          <Toggle
            label="Mandar o convite sozinho"
            hint="Só para quem compareceu. Não vai para falta, cancelamento nem para quem pediu para não receber mensagens."
            checked={on}
            onChange={setOn}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Horas depois do atendimento" hint="Sai das 8h às 20h.">
              {(id) => (
                <input id={id} type="number" required min={REVIEW_AFTER_HOURS.min} max={REVIEW_AFTER_HOURS.max} value={horas} onChange={(e) => setHoras(e.target.value)} className={`${inputBaseCls} w-24`} />
              )}
            </Field>
            <Field label="Meses entre convites" hint="O mesmo paciente recebe no máximo um convite neste tempo. Vale também para o botão.">
              {(id) => (
                <input id={id} type="number" required min={REVIEW_EVERY_MONTHS.min} max={REVIEW_EVERY_MONTHS.max} value={meses} onChange={(e) => setMeses(e.target.value)} className={`${inputBaseCls} w-24`} />
              )}
            </Field>
          </div>
        </div>

        {settings.waiting === 'NO_WHATSAPP' && <p className="text-sm text-warning">Conecte o WhatsApp oficial da clínica. Sem ele, o convite não sai.</p>}
        {settings.waiting === 'META' && (
          <p className="text-sm text-warning">Aguardando a Meta: mande o texto do convite para aprovação em WhatsApp e mensagens, no quadro Avaliação no Google.</p>
        )}
        <p className="text-xs text-muted-foreground">
          O convite vai para todos os atendidos, sem perguntar antes se gostaram: escolher só os satisfeitos é contra as regras do Google. Quantos saíram e quantos foram lidos está em{' '}
          <Link href="/relatorios/agenda?tipo=avaliacoes" className="text-primary underline underline-offset-2">
            Relatórios da agenda
          </Link>
          .
        </p>
        <ErrorText>{erro}</ErrorText>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending} className="btn-primary btn-md">
            {pending ? 'Salvando…' : 'Salvar'}
          </button>
          <span role="status" className="text-sm text-muted-foreground">
            {msg}
          </span>
        </div>
      </form>
    </Panel>
  );
}
