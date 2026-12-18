'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { useSegment } from '@/components/segment-provider';
import { useTransition } from '@/components/use-transition';
import { SEGMENT_INFO, SEGMENTS, type Segment } from '@/lib/segment';
import { changeClinicType } from '../clinic-actions';

/** O que muda na tela ao trocar para cada tipo, em linguagem de quem usa. */
const O_QUE_MUDA: Record<Segment, { agenda: string[]; crm: string[] }> = {
  ESTETICA: {
    agenda: [
      'O odontograma, os dentes da evolução e o plano por dente somem das telas.',
      'No orçamento, o campo de dente vira região.',
      'Contratos e recibos gerados a partir de agora falam em serviços de estética.',
      'A lista de conselhos dos profissionais passa a ter CRM, CRBM, COREN e CREFITO.',
    ],
    crm: ['Os modelos prontos de robô passam a oferecer procedimentos de estética.'],
  },
  ODONTOLOGIA: {
    agenda: [
      'O odontograma volta, com todas as marcações que já existiam.',
      'O orçamento volta a ter a escolha de dentes.',
      'Contratos e recibos gerados a partir de agora voltam a seguir o registro do responsável.',
    ],
    crm: ['Os modelos prontos de robô passam a oferecer procedimentos de odontologia.'],
  },
};

/** Configurações › Clínica › Tipo de clínica. Só aparece para o dono. */
export function ClinicTypePanel({ agenda }: { agenda: boolean }) {
  const router = useRouter();
  const { segment } = useSegment();
  const [escolha, setEscolha] = useState<Segment>(segment);
  const [erro, setErro] = useState('');
  const [salvo, setSalvo] = useState(false);
  const [pending, start] = useTransition();
  const mudou = escolha !== segment;
  const lista = [...(agenda ? O_QUE_MUDA[escolha].agenda : []), ...O_QUE_MUDA[escolha].crm];

  function trocar() {
    start(async () => {
      setErro('');
      const r = await changeClinicType(escolha).catch(() => ({
        ok: false as const,
        message: 'Não foi possível salvar. Confira a internet e tente de novo.',
      }));
      if (!r.ok) {
        setErro(r.message);
        return;
      }
      setSalvo(true);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="tipo-heading" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="tipo-heading" className="text-base font-semibold">Tipo de clínica</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">O sistema mostra só o que serve para o tipo escolhido.</p>
      </div>
      <div className="space-y-5 p-5">
        <fieldset>
          <legend className="sr-only">Tipo de clínica</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {SEGMENTS.map((s) => {
              const on = escolha === s;
              return (
                <label
                  key={s}
                  className={`flex cursor-pointer flex-col rounded-xl border p-4 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring ${
                    on ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border hover:border-primary/40'
                  }`}
                >
                  <input
                    type="radio"
                    name="tipo-clinica"
                    value={s}
                    checked={on}
                    onChange={() => {
                      setEscolha(s);
                      setSalvo(false);
                      setErro('');
                    }}
                    className="sr-only"
                  />
                  <span className="flex items-center justify-between gap-2 font-semibold">
                    {SEGMENT_INFO[s].name}
                    {on && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
                  </span>
                  <span className="mt-1 text-sm text-muted-foreground">{SEGMENT_INFO[s].description}</span>
                  {segment === s && <span className="mt-2 text-xs font-medium text-muted-foreground">Tipo atual</span>}
                </label>
              );
            })}
          </div>
        </fieldset>

        {mudou && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="font-semibold">O que muda para toda a equipe ao trocar para {SEGMENT_INFO[escolha].name}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {lista.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p className="mt-2">Nada é apagado. Se a clínica voltar ao tipo de antes, tudo aparece de novo.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={trocar} disabled={pending} className="btn-primary btn-md">
                {pending ? 'Trocando...' : `Trocar para ${SEGMENT_INFO[escolha].name}`}
              </button>
              <button type="button" onClick={() => setEscolha(segment)} disabled={pending} className="btn-outline btn-md">
                Cancelar
              </button>
            </div>
          </div>
        )}
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        <p aria-live="polite" className="text-sm text-success">
          {salvo && !mudou && 'Tipo da clínica trocado.'}
        </p>
      </div>
    </section>
  );
}
