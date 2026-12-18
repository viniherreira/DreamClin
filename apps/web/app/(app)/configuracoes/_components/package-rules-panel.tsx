'use client';

import { useState } from 'react';
import { useTransition } from '@/components/use-transition';
import { ErrorText, Field, inputBaseCls, Panel, Toggle } from '@/components/fin/ui';
import type { AestheticRules } from '@/lib/packages';
import { updatePackageRules } from '../rules-actions';

/** Regras dos pacotes de sessões (clínica de estética). */
export function PackageRulesPanel({ rules }: { rules: AestheticRules }) {
  const [falta, setFalta] = useState(rules.missConsumes);
  const [dias, setDias] = useState(String(rules.idleDays));
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <Panel title="Pacotes de sessões" description="Como a clínica trata as sessões vendidas em pacote.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setErro('');
            setMsg('');
            const r = await updatePackageRules({ missConsumes: falta, idleDays: Number(dias) });
            if (r.ok) setMsg('Regras salvas.');
            else setErro(r.message);
          });
        }}
      >
        <Toggle label="Falta gasta uma sessão" hint="Vale para os pacotes vendidos a partir de agora. Os que já existem seguem a regra do dia da venda." checked={falta} onChange={setFalta} />
        <Field label="Avisar paciente parado depois de" hint="Com sessão para fazer e nada marcado, o paciente entra na tela Retorno. De 7 a 365 dias.">
          {(id) => (
            <span className="flex items-center gap-2">
              <input id={id} type="number" min={7} max={365} required value={dias} onChange={(e) => setDias(e.target.value)} className={`${inputBaseCls} w-24`} />
              <span className="text-sm text-muted-foreground">dias</span>
            </span>
          )}
        </Field>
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
