'use client';

import { useState } from 'react';
import { ErrorText, Field, inputCls } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { addLab } from '../actions';
import type { Option } from '../data';

/** Escolher o laboratório ou cadastrar um novo sem sair da janela. */
export function LabSelect({ value, labs, onChange, onNew, hint }: { value: string; labs: Option[]; onChange: (id: string) => void; onNew: (l: Option) => void; hint?: string }) {
  const [novo, setNovo] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const salvar = () =>
    start(async () => {
      setErro('');
      const r = await addLab({ name: novo ?? '' });
      if (!r.ok) return setErro(r.message);
      onNew(r.data);
      onChange(r.data.id);
      setNovo(null);
    });

  return (
    <div>
      {novo === null ? (
        <>
          <Field label="Laboratório" hint={hint}>
            {(id) => (
              <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
                <option value="">{labs.length ? 'Escolha' : 'Nenhum cadastrado'}</option>
                {labs.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            )}
          </Field>
          <button type="button" onClick={() => setNovo('')} className="mt-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            Cadastrar laboratório
          </button>
        </>
      ) : (
        <>
          <Field label="Nome do laboratório novo">
            {(id) => (
              <input
                id={id}
                autoFocus
                value={novo}
                maxLength={120}
                onChange={(e) => setNovo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  salvar();
                }}
                className={inputCls}
              />
            )}
          </Field>
          <div className="mt-1.5 flex gap-2">
            <button type="button" onClick={salvar} disabled={pending} className="btn-outline btn-sm">{pending ? 'Salvando...' : 'Salvar laboratório'}</button>
            <button type="button" onClick={() => { setNovo(null); setErro(''); }} className="btn-ghost btn-sm">Cancelar</button>
          </div>
          <ErrorText>{erro}</ErrorText>
        </>
      )}
    </div>
  );
}
