'use client';

import { Field, inputCls, MoneyInput } from '@/components/fin/ui';
import { REWARD_LABEL, REWARD_TYPES, type RewardInput, type RewardType } from '@/lib/referrals';

/** Tipo, valor e observação da recompensa: no registro e na recompensa padrão da clínica. */
export function RewardFields({ value, onChange, wallet }: { value: RewardInput; onChange: (v: RewardInput) => void; wallet: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Tipo">
        {(id) => (
          <select id={id} value={value.type} onChange={(e) => onChange({ ...value, type: e.target.value as RewardType })} className={inputCls}>
            {REWARD_TYPES.filter((t) => wallet || t !== 'WALLET').map((t) => (
              <option key={t} value={t}>
                {REWARD_LABEL[t]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={value.type === 'WALLET' ? 'Valor do crédito' : 'Valor (opcional)'}>{(id) => <MoneyInput id={id} value={value.amountCents ?? 0} onChange={(c) => onChange({ ...value, amountCents: c || null })} />}</Field>
      <Field label={value.type === 'GIFT' ? 'Qual brinde' : value.type === 'OTHER' ? 'Qual recompensa' : 'Observação (opcional)'} className="sm:col-span-2">
        {(id) => <input id={id} value={value.note ?? ''} maxLength={300} onChange={(e) => onChange({ ...value, note: e.target.value })} className={inputCls} />}
      </Field>
    </div>
  );
}
