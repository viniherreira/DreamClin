'use client';

import { useMemo, useState } from 'react';
import { Gift, Link2 } from 'lucide-react';
import { ErrorText, inputCls, Modal, Toggle } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { dayBR } from '@/lib/financeiro/dates';
import { rewardText, STAGE_LABEL, STAGES, type RewardInput, type Stage } from '@/lib/referrals';
import type { ReferralView } from '@/lib/referrals-server';
import { saveRewardRule } from '../actions';
import { ReferralDetail } from './referral-detail';
import { ReferralReportView } from './referral-report';
import { RewardFields } from './reward-fields';

const COR: Record<Stage, string> = { RECEIVED: 'bg-slate-400', SCHEDULED: 'bg-sky-500', APPROVED: 'bg-blue-600', TREATMENT: 'bg-amber-500', CONFIRMED: 'bg-emerald-500', REWARDED: 'bg-emerald-700' };

export interface ReferralsViewProps {
  referrals: ReferralView[];
  today: string;
  canConfigure: boolean;
  /** Dono e administrador desfazem uma recompensa registrada por engano. */
  canUndo: boolean;
  /** Financeiro completo ligado: a recompensa pode virar crédito. */
  wallet: boolean;
  rule: RewardInput | null;
  /** O texto de agradecimento já foi aprovado pela Meta. */
  thanksReady: boolean;
}

export function ReferralsView({ referrals, today, canConfigure, canUndo, wallet, rule, thanksReady }: ReferralsViewProps) {
  const [aba, setAba] = useState<'quadro' | 'relatorio'>('quadro');
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [regra, setRegra] = useState(false);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return q ? referrals.filter((r) => r.person.toLowerCase().includes(q) || r.referrer.toLowerCase().includes(q)) : referrals;
  }, [referrals, busca]);
  const indicacao = referrals.find((r) => r.id === aberta);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Indicações" className="flex gap-1 rounded-lg bg-surface-alt p-1">
          {(['quadro', 'relatorio'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={aba === t} onClick={() => setAba(t)} className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${aba === t ? 'bg-surface text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {t === 'quadro' ? 'Quadro' : 'Relatório'}
            </button>
          ))}
        </div>
        {canConfigure && (
          <button type="button" onClick={() => setRegra(true)} className="btn-outline btn-md">
            <Gift className="h-4 w-4" aria-hidden="true" /> {rule ? 'Recompensa padrão' : 'Definir recompensa padrão'}
          </button>
        )}
      </div>

      {aba === 'relatorio' ? (
        <ReferralReportView today={today} thanksReady={thanksReady} />
      ) : referrals.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-12 text-center">
          <p className="font-medium">Nenhuma indicação ainda</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Preencha &quot;Indicado por&quot; no cadastro do paciente, aba Marketing. Ou abra a ficha de um paciente, clique em Mais e mande o link de indicação dele.
          </p>
        </div>
      ) : (
        <>
          <input type="search" aria-label="Buscar por nome" placeholder="Quem veio ou quem indicou" value={busca} onChange={(e) => setBusca(e.target.value)} className={`${inputCls} sm:w-72`} />
          <div className="relative overflow-x-auto pb-3">
            <div className="flex min-w-max gap-3">
              {STAGES.map((s) => (
                <Coluna key={s} stage={s} referrals={visiveis.filter((r) => r.stage === s)} onOpen={setAberta} />
              ))}
            </div>
          </div>
        </>
      )}

      {indicacao && <ReferralDetail key={indicacao.id} referral={indicacao} rule={rule} wallet={wallet} canUndo={canUndo} thanksReady={thanksReady} onClose={() => setAberta(null)} />}
      {regra && <RegraPadrao rule={rule} wallet={wallet} onClose={() => setRegra(false)} />}
    </>
  );
}

function Coluna({ stage, referrals, onOpen }: { stage: Stage; referrals: ReferralView[]; onOpen: (id: string) => void }) {
  return (
    <section aria-labelledby={`indicacao-${stage}`} className="flex w-[16rem] shrink-0 flex-col rounded-2xl border border-border bg-surface-alt/50 p-2">
      <h2 id={`indicacao-${stage}`} className="flex items-center gap-2 px-1.5 pb-2 pt-1 text-sm font-semibold">
        <span className={`h-2 w-2 rounded-full ${COR[stage]}`} aria-hidden="true" />
        {STAGE_LABEL[stage]}
        <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{referrals.length}</span>
      </h2>
      <ul className="min-h-24 flex-1 space-y-2">
        {referrals.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="w-full rounded-xl border border-border bg-surface p-3 text-left text-sm shadow-card hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-ring">
              <span className="line-clamp-2 font-medium">{r.person}</span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">Indicação de {r.referrer}</span>
              {r.reward && <span className="mt-1.5 line-clamp-2 block text-xs font-medium text-emerald-700 dark:text-emerald-400">{rewardText(r.reward)}</span>}
              <span className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                Desde {dayBR(r.since)}
                {r.viaLink && (
                  <span className="inline-flex items-center gap-1">
                    <Link2 className="h-3 w-3" aria-hidden="true" /> Link
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {stage === 'REWARDED' && <p className="px-1.5 pt-2 text-xs text-muted-foreground">Recompensadas nos últimos 90 dias. As mais antigas ficam no relatório.</p>}
    </section>
  );
}

/** A recompensa que já vem preenchida na hora de registrar. Só sugere. */
function RegraPadrao({ rule, wallet, onClose }: { rule: RewardInput | null; wallet: boolean; onClose: () => void }) {
  const [ligada, setLigada] = useState(Boolean(rule));
  const [v, setV] = useState<RewardInput>(rule ?? { type: wallet ? 'WALLET' : 'DISCOUNT', amountCents: null, note: null });
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <Modal open onOpenChange={(x) => !x && onClose()} title="Recompensa padrão" description="Já vem preenchida quando a recepção vai registrar a recompensa. Nada é dado sozinho.">
      <div className="space-y-4">
        <Toggle label="Sugerir uma recompensa" checked={ligada} onChange={setLigada} />
        {ligada && <RewardFields value={v} onChange={setV} wallet={wallet} />}
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost btn-md">
            Cancelar
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setErro('');
                const r = await saveRewardRule(ligada ? v : null).catch(() => ({ ok: false as const, message: 'Não deu para salvar. Confira a internet e tente de novo.' }));
                if (r.ok) onClose();
                else setErro(r.message);
              })
            }
            className="btn-primary btn-md"
          >
            Salvar
          </button>
        </div>
      </div>
    </Modal>
  );
}
