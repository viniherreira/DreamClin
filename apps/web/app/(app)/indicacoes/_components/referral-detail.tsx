'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Gift, MessageCircle } from 'lucide-react';
import { Badge, ErrorText, Modal } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { dayBR } from '@/lib/financeiro/dates';
import { formatCents } from '@/lib/financeiro/money';
import { reached, rewardText, STAGE_HINT, STAGE_LABEL, STAGES, type RewardInput } from '@/lib/referrals';
import type { ReferralView } from '@/lib/referrals-server';
import { confirmReferral, dismissReferral, rewardReferral, thankReferrer, undoReward } from '../actions';
import { RewardFields } from './reward-fields';

type Resposta = { ok: true } | { ok: false; message: string };

export interface ReferralDetailProps {
  referral: ReferralView;
  rule: RewardInput | null;
  wallet: boolean;
  canUndo: boolean;
  thanksReady: boolean;
  onClose: () => void;
}

export function ReferralDetail({ referral: r, rule, wallet, canUndo, thanksReady, onClose }: ReferralDetailProps) {
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [tirando, setTirando] = useState(false);
  const [desfazendo, setDesfazendo] = useState(false);
  const [pending, start] = useTransition();
  const agir = (fn: () => Promise<Resposta>, ok?: string) =>
    start(async () => {
      setErro('');
      setAviso('');
      const res = await fn().catch(() => ({ ok: false as const, message: 'Não deu para salvar. Confira a internet e tente de novo.' }));
      if (!res.ok) return setErro(res.message);
      if (ok) setAviso(ok);
      else onClose();
    });

  return (
    <Modal open onOpenChange={(x) => !x && onClose()} size="lg" title={r.person} description={`Indicação de ${r.referrer}, em ${dayBR(r.day)}${r.viaLink ? ', pelo link' : ''}`}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={r.stage === 'REWARDED' ? 'green' : 'blue'}>{STAGE_LABEL[r.stage]}</Badge>
          <span className="text-sm text-muted-foreground">desde {dayBR(r.since)}</span>
          <span className="ml-auto flex gap-4 text-sm font-medium text-primary">
            {r.patientId ? (
              <Link href={`/pacientes/${r.patientId}`} className="hover:underline">
                Ficha de quem veio
              </Link>
            ) : (
              r.leadId && (
                <Link href={`/crm/leads/${r.leadId}`} className="hover:underline">
                  Abrir no CRM
                </Link>
              )
            )}
            {r.referrerId && (
              <Link href={`/pacientes/${r.referrerId}`} className="hover:underline">
                Ficha de quem indicou
              </Link>
            )}
          </span>
        </div>

        <ol className="space-y-2" aria-label="Etapas da indicação">
          {STAGES.map((s) => {
            const feita = reached(r.stage, s);
            return (
              <li key={s} aria-current={s === r.stage ? 'step' : undefined} className="flex gap-2.5 text-sm">
                <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${feita ? 'bg-primary text-primary-foreground' : 'border border-border'}`}>
                  {feita && <Check className="h-3 w-3" aria-label="Etapa concluída" />}
                </span>
                <span className={feita ? '' : 'text-muted-foreground'}>
                  <span className={s === r.stage ? 'font-semibold' : 'font-medium'}>{STAGE_LABEL[s]}</span>
                  <span className="block text-xs text-muted-foreground">{STAGE_HINT[s]}</span>
                </span>
              </li>
            );
          })}
        </ol>

        {r.approvedCents !== null && r.receivedCents !== null && (r.approvedCents > 0 || r.receivedCents > 0) && (
          <p className="rounded-lg bg-surface-alt px-3 py-2 text-sm">
            Orçamentos aprovados: <strong>{formatCents(r.approvedCents)}</strong>. Já pagou: <strong>{formatCents(r.receivedCents)}</strong>.
          </p>
        )}

        <ErrorText>{erro}</ErrorText>
        {aviso && (
          <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            {aviso}
          </p>
        )}

        {r.reward ? (
          <section aria-labelledby="recompensa-dada" className="rounded-xl border border-border p-4">
            <h3 id="recompensa-dada" className="flex items-center gap-2 text-sm font-semibold">
              <Gift className="h-4 w-4 text-primary" aria-hidden="true" /> Recompensa de {r.referrer}
            </h3>
            <p className="mt-1 text-sm">{rewardText(r.reward)}</p>
            <p className="text-xs text-muted-foreground">Registrada em {dayBR(r.reward.day)}</p>
            {canUndo &&
              (desfazendo ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  <span>{r.reward.type === 'WALLET' ? 'O crédito sai da carteira. Desfazer?' : 'Desfazer a recompensa?'}</span>
                  <button type="button" disabled={pending} onClick={() => agir(() => undoReward(r.id))} className="btn-danger btn-sm">
                    Desfazer
                  </button>
                  <button type="button" onClick={() => setDesfazendo(false)} className="btn-ghost btn-sm">
                    Voltar
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setDesfazendo(true)} className="btn-ghost btn-sm -ml-2 mt-2">
                  Registrei por engano
                </button>
              ))}
          </section>
        ) : (
          r.patientId && <Recompensa referral={r} rule={rule} wallet={wallet && Boolean(r.referrerId)} pending={pending} onSave={(v) => agir(() => rewardReferral(r.id, v))} />
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {!reached(r.stage, 'CONFIRMED') && (
            <button type="button" disabled={pending} onClick={() => agir(() => confirmReferral(r.id), 'Indicação confirmada.')} className="btn-outline btn-sm">
              <Check className="h-4 w-4" aria-hidden="true" /> Confirmar indicação
            </button>
          )}
          {r.referrerId && !r.thankedOn && (
            <button type="button" disabled={pending || !thanksReady} aria-describedby={thanksReady ? undefined : 'agradecer-aviso'} onClick={() => agir(() => thankReferrer(r.referrerId!), 'Agradecimento enviado.')} className="btn-outline btn-sm">
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> Agradecer pelo WhatsApp
            </button>
          )}
          {r.thankedOn && <span className="text-sm text-muted-foreground">Agradecido em {dayBR(r.thankedOn)}</span>}
          {r.stage !== 'REWARDED' &&
            (tirando ? (
              <span className="ml-auto flex flex-wrap items-center gap-2 text-sm">
                O &quot;Indicado por&quot; também sai da ficha.
                <button type="button" disabled={pending} onClick={() => agir(() => dismissReferral(r.id))} className="btn-danger btn-sm">
                  Tirar do quadro
                </button>
                <button type="button" onClick={() => setTirando(false)} className="btn-ghost btn-sm">
                  Voltar
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setTirando(true)} className="btn-ghost btn-sm ml-auto text-destructive">
                Não foi indicação
              </button>
            ))}
        </div>
        {r.referrerId && !r.thankedOn && !thanksReady && (
          <p id="agradecer-aviso" className="text-xs text-muted-foreground">
            O agradecimento fica aguardando a Meta aprovar o texto. Envie em Configurações, Comunicação, &quot;Agradecer a indicação&quot;.
          </p>
        )}
      </div>
    </Modal>
  );
}

function Recompensa({ referral: r, rule, wallet, pending, onSave }: { referral: ReferralView; rule: RewardInput | null; wallet: boolean; pending: boolean; onSave: (v: RewardInput) => void }) {
  const usaRegra = rule && (rule.type !== 'WALLET' || wallet) ? rule : null;
  const [v, setV] = useState<RewardInput>(usaRegra ?? { type: 'DISCOUNT', amountCents: null, note: null });
  return (
    <section aria-labelledby="recompensa-nova" className="space-y-3 rounded-xl border border-border p-4">
      <div>
        <h3 id="recompensa-nova" className="flex items-center gap-2 text-sm font-semibold">
          <Gift className="h-4 w-4 text-primary" aria-hidden="true" /> Recompensa para {r.referrer}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {usaRegra ? 'Veio da recompensa padrão da clínica. Confira antes de registrar.' : 'Registre quando a clínica entregar a recompensa.'}
          {!reached(r.stage, 'CONFIRMED') && ' Esta indicação ainda não foi confirmada.'}
        </p>
      </div>
      <RewardFields value={v} onChange={setV} wallet={wallet} />
      {v.type === 'WALLET' && <p className="text-xs text-muted-foreground">O valor entra na carteira de {r.referrer} e pode ser usado para pagar uma conta no Financeiro.</p>}
      <button type="button" disabled={pending} onClick={() => onSave(v)} className="btn-primary btn-sm">
        Registrar recompensa
      </button>
    </section>
  );
}
