'use client';

import { inputBaseCls, MoneyInput, Toggle } from '@/components/fin/ui';
import { BLOCK_LEVEL_LABEL, BLOCK_LEVELS, type BlockLevel, type DebtBlockRules } from '@/lib/financeiro/debt-block';

/** Regras de pendência: o que conta e o que acontece ao agendar. */
export function DebtRules({ rules, templates, onChange }: { rules: DebtBlockRules; templates: { id: string; name: string }[]; onChange: (r: DebtBlockRules) => void }) {
  const muda = (parte: Partial<DebtBlockRules>) => onChange({ ...rules, ...parte });
  const nivel = (id: string, rotulo: string, valor: BlockLevel, set: (v: BlockLevel) => void) => (
    <select id={id} aria-label={rotulo} value={valor} onChange={(e) => set(e.target.value as BlockLevel)} className={`${inputBaseCls} w-full sm:w-72`}>
      {BLOCK_LEVELS.map((l) => (
        <option key={l} value={l}>
          {BLOCK_LEVEL_LABEL[l]}
        </option>
      ))}
    </select>
  );
  const marcar = (id: string, on: boolean) => muda({ documentTemplateIds: on ? [...rules.documentTemplateIds, id] : rules.documentTemplateIds.filter((x) => x !== id) });

  return (
    <>
      <p className="py-3 text-xs text-muted-foreground">
        Escolha o que acontece quando alguém da equipe marca horário para um paciente com pendência. Em “pedir liberação”, um dono ou administrador precisa aprovar. No agendamento online, “pedir liberação” e “bloquear” mostram só a frase “Entre em contato com a clínica para agendar”, sem dizer o motivo.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <label htmlFor="pend-dias">Conta vencida há mais de</label>
          <input id="pend-dias" type="number" min={0} max={3650} value={rules.overdueDays} onChange={(e) => muda({ overdueDays: Math.max(0, Number(e.target.value) || 0) })} className={`${inputBaseCls} w-20 text-right`} />
          dias
        </div>
        {nivel('pend-vencida', 'Conta vencida: o que acontece', rules.overdueLevel, (v) => muda({ overdueLevel: v }))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <label htmlFor="pend-saldo">Saldo devedor acima de</label>
            <div className="w-32">
              <MoneyInput id="pend-saldo" value={rules.balanceCents} onChange={(v) => muda({ balanceCents: v ?? 0 })} />
            </div>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Soma tudo o que está em aberto, inclusive parcelas que ainda vão vencer.</p>
        </div>
        {nivel('pend-devedor', 'Saldo devedor: o que acontece', rules.balanceLevel, (v) => muda({ balanceLevel: v }))}
      </div>
      <div className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Documento obrigatório sem assinatura</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Por exemplo, o contrato do orçamento. Vale a versão mais nova de cada documento do paciente.</p>
          </div>
          {nivel('pend-documento', 'Documento sem assinatura: o que acontece', rules.documentLevel, (v) => muda({ documentLevel: v }))}
        </div>
        {rules.documentLevel !== 'OFF' &&
          (templates.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Nenhum modelo de documento cadastrado. Crie em Configurações, Documentos.</p>
          ) : (
            <fieldset className="mt-3">
              <legend className="text-xs font-medium text-muted-foreground">Quais documentos</legend>
              <div className="mt-1.5 grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
                {templates.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={rules.documentTemplateIds.includes(t.id)} onChange={(e) => marcar(t.id, e.target.checked)} className="h-4 w-4 rounded accent-primary" />
                    {t.name}
                  </label>
                ))}
              </div>
              {rules.documentTemplateIds.length === 0 && <p className="mt-2 text-xs text-destructive">Marque pelo menos um documento para esta regra valer.</p>}
            </fieldset>
          ))}
      </div>
      {rules.documentLevel !== 'OFF' && <Toggle label="Exigir também de quem ainda não recebeu o documento" hint="Quem tem orçamento aprovado e ainda está sem o documento na ficha também conta como pendência." checked={rules.documentOnQuote} onChange={(v) => muda({ documentOnQuote: v })} />}
    </>
  );
}
