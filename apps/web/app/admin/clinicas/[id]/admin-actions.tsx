'use client';

import { useEffect, useRef, useState } from 'react';
import { useTransition } from '@/components/use-transition';
import {
  extendTrialAction,
  grantComplimentaryAction,
  removeComplimentaryAction,
  setCrmAction,
  type AdminResult,
} from './actions';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Pedido = { texto: string; botao: string; acao: () => Promise<AdminResult> };

/**
 * Os botões da ficha. Toda ação pede confirmação antes, ali mesmo no painel,
 * porque mexe na conta de um cliente (e, na cortesia e no CRM, no Asaas).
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
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [nota, setNota] = useState('');
  const [dias, setDias] = useState(7);
  // O botão clicado some quando a confirmação aparece: o foco vai para ela.
  const confirmarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pedido) confirmarRef.current?.focus();
  }, [pedido]);

  const pedir = (p: Pedido) => {
    setResultado(null);
    setPedido(p);
  };

  const confirmar = () => {
    if (!pedido) return;
    const { acao } = pedido;
    iniciar(async () => {
      const r = await acao();
      setResultado(r);
      setPedido(null);
      if (r.ok) setNota('');
    });
  };

  const campo =
    'h-9 rounded-lg border border-border bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

  const aviso = (
    <p aria-live="polite" className={`pt-4 text-sm empty:hidden ${resultado?.ok === false ? 'text-destructive' : 'text-muted-foreground'}`}>
      {resultado?.message}
    </p>
  );

  if (pedido) {
    return (
      <div>
      <div role="alertdialog" aria-labelledby="admin-confirmar" className="rounded-lg border border-border-strong bg-surface-alt p-4">
        <p id="admin-confirmar" className="text-sm">
          {pedido.texto}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" ref={confirmarRef} disabled={pendente} onClick={confirmar} className="btn-primary btn-sm">
            {pendente ? 'Salvando…' : pedido.botao}
          </button>
          <button type="button" disabled={pendente} onClick={() => setPedido(null)} className="btn-ghost btn-sm">
            Voltar
          </button>
        </div>
      </div>
      {aviso}
      </div>
    );
  }

  return (
    <div className="divide-y divide-border">
      <div className="pb-4">
        <h3 className="text-sm font-medium">Cortesia</h3>
        {complimentary ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">Sem cobrança e com acesso completo</p>
            <button
              type="button"
              className="btn-outline btn-sm mt-3"
              onClick={() =>
                pedir({
                  texto: `Retirar a cortesia de ${clinicName}? O acesso passa a seguir as datas da assinatura e pode ficar só leitura na hora.`,
                  botao: 'Retirar cortesia',
                  acao: () => removeComplimentaryAction(tenantId),
                })
              }
            >
              Retirar cortesia
            </button>
          </>
        ) : (
          <form
            className="mt-2 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              pedir({
                texto: `Dar cortesia a ${clinicName}? A cobrança no Asaas será encerrada.`,
                botao: 'Dar cortesia',
                acao: () => grantComplimentaryAction(tenantId, nota),
              });
            }}
          >
            <label className="block text-sm">
              <span className="text-xs text-muted-foreground">Motivo</span>
              <input
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                maxLength={300}
                required
                placeholder="Ex.: clínica parceira do piloto"
                className={`${campo} mt-1 w-full`}
              />
            </label>
            <button type="submit" className="btn-outline btn-sm">
              Dar cortesia
            </button>
          </form>
        )}
      </div>

      {canExtendTrial && (
        <div className="py-4">
          <h3 className="text-sm font-medium">Teste grátis</h3>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="text-sm">
              <span className="text-xs text-muted-foreground" aria-hidden="true">Estender por</span>
              <Select value={String(dias)} onValueChange={(v) => setDias(Number(v))}>
                <SelectTrigger aria-label="Estender por" className="mt-1 h-9 w-28 bg-surface">
                  <SelectValue>{dias} dias</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 dias</SelectItem>
                  <SelectItem value="14">14 dias</SelectItem>
                  <SelectItem value="30">30 dias</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <button
              type="button"
              className="btn-outline btn-sm h-9"
              onClick={() =>
                pedir({
                  texto: `Estender o teste de ${clinicName} em ${dias} dias?`,
                  botao: `Estender ${dias} dias`,
                  acao: () => extendTrialAction(tenantId, dias),
                })
              }
            >
              Estender teste
            </button>
          </div>
        </div>
      )}

      <div className="pt-4">
        <h3 className="text-sm font-medium">CRM</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {crmEnabled ? 'Ligado' : 'Desligado'}. Segue as regras da tela de Plano: 14 dias grátis na primeira vez e valor recalculado no
          Asaas.
        </p>
        <button
          type="button"
          className="btn-outline btn-sm mt-3"
          onClick={() =>
            pedir(
              crmEnabled
                ? {
                    texto: `Desligar o CRM de ${clinicName}? Sai da cobrança; os leads ficam guardados.`,
                    botao: 'Desligar CRM',
                    acao: () => setCrmAction(tenantId, false),
                  }
                : {
                    texto: `Ligar o CRM de ${clinicName}? O proprietário ganha acesso.`,
                    botao: 'Ligar CRM',
                    acao: () => setCrmAction(tenantId, true),
                  },
            )
          }
        >
          {crmEnabled ? 'Desligar CRM' : 'Ligar CRM'}
        </button>
      </div>

      {aviso}
    </div>
  );
}
