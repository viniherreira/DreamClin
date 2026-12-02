'use client';

import { useState, useTransition } from 'react';
import {
  extendTrialAction,
  grantComplimentaryAction,
  removeComplimentaryAction,
  setCrmAction,
  type AdminResult,
} from './actions';

/**
 * Os botões da ficha. Toda ação pede confirmação antes, porque mexe na conta
 * de um cliente (e, na cortesia e no CRM, no Asaas).
 */
export function AdminActions({
  tenantId,
  clinicName,
  complimentary,
  canExtendTrial,
  crmEnabled,
}: {
  tenantId: string;
  clinicName: string;
  complimentary: boolean;
  canExtendTrial: boolean;
  crmEnabled: boolean;
}) {
  const [pendente, iniciar] = useTransition();
  const [resultado, setResultado] = useState<AdminResult | null>(null);
  const [nota, setNota] = useState('');
  const [dias, setDias] = useState(7);

  const rodar = (pergunta: string, acao: () => Promise<AdminResult>) => {
    if (!window.confirm(pergunta)) return;
    setResultado(null);
    iniciar(async () => {
      const r = await acao();
      setResultado(r);
      if (r.ok) setNota('');
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-medium">Cortesia</h3>
        {complimentary ? (
          <div className="mt-2">
            <p className="text-sm text-muted-foreground">Sem cobrança e com acesso completo.</p>
            <button
              type="button"
              disabled={pendente}
              className="btn-outline btn-md mt-2"
              onClick={() =>
                rodar(
                  `Retirar a cortesia de ${clinicName}? O acesso passa a seguir as datas da assinatura e pode ficar só leitura na hora.`,
                  () => removeComplimentaryAction(tenantId),
                )
              }
            >
              Retirar cortesia
            </button>
          </div>
        ) : (
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              rodar(`Dar cortesia a ${clinicName}? A cobrança no Asaas será encerrada.`, () =>
                grantComplimentaryAction(tenantId, nota),
              );
            }}
          >
            <label className="min-w-[220px] flex-1 text-sm">
              <span className="text-muted-foreground">Motivo</span>
              <input
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                maxLength={300}
                required
                placeholder="Ex.: clínica parceira do piloto"
                className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              />
            </label>
            <button type="submit" disabled={pendente} className="btn-outline btn-md">
              Dar cortesia
            </button>
          </form>
        )}
      </div>

      {canExtendTrial && (
        <div>
          <h3 className="text-sm font-medium">Teste grátis</h3>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm">
              <span className="text-muted-foreground">Estender por</span>
              <select
                value={dias}
                onChange={(e) => setDias(Number(e.target.value))}
                className="mt-1 block h-9 rounded-lg border border-border bg-surface px-3 text-sm"
              >
                <option value={7}>7 dias</option>
                <option value={14}>14 dias</option>
                <option value={30}>30 dias</option>
              </select>
            </label>
            <button
              type="button"
              disabled={pendente}
              className="btn-outline btn-md"
              onClick={() => rodar(`Estender o teste de ${clinicName} em ${dias} dias?`, () => extendTrialAction(tenantId, dias))}
            >
              Estender teste
            </button>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium">CRM</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {crmEnabled ? 'Ligado.' : 'Desligado.'} Segue as regras da tela de Plano: 14 dias grátis na primeira vez e valor recalculado no Asaas.
        </p>
        <button
          type="button"
          disabled={pendente}
          className="btn-outline btn-md mt-2"
          onClick={() =>
            rodar(
              crmEnabled
                ? `Desligar o CRM de ${clinicName}? Sai da cobrança; os leads ficam guardados.`
                : `Ligar o CRM de ${clinicName}? O proprietário ganha acesso.`,
              () => setCrmAction(tenantId, !crmEnabled),
            )
          }
        >
          {crmEnabled ? 'Desligar CRM' : 'Ligar CRM'}
        </button>
      </div>

      <p aria-live="polite" className={`text-sm ${resultado?.ok === false ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>
        {pendente ? 'Salvando…' : resultado?.message}
      </p>
    </div>
  );
}
