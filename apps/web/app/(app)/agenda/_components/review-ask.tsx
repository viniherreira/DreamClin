'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';
import { useTransition } from '@/components/use-transition';
import { INVITE_STATUS_TEXT } from '@/lib/review-invites';
import type { ReviewState } from '@/lib/review-invites-server';
import { instantDateBR } from '@/lib/tz';
import { askReviewAction } from '../review-actions';

/** "Pedir avaliação" no Google, só em atendimento feito. */
export function ReviewAsk({ appointmentId, state, onSent }: { appointmentId: string; state: ReviewState; onSent: () => Promise<void> | void }) {
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const { invite, problem } = state;
  const falhou = invite?.status === 'FAILED';

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {(!invite || falhou) && (
        <button
          type="button"
          disabled={pending || Boolean(problem)}
          onClick={() =>
            start(async () => {
              setErro('');
              const r = await askReviewAction(appointmentId);
              if (!r.ok) setErro(r.message);
              await onSent();
            })
          }
          className="btn-outline btn-sm"
        >
          <Star className="h-3.5 w-3.5" aria-hidden="true" /> {pending ? 'Mandando…' : falhou ? 'Pedir avaliação de novo' : 'Pedir avaliação'}
        </button>
      )}
      {invite && (
        <span className="text-xs text-muted-foreground">
          Convite para avaliar no Google em {instantDateBR(invite.at)}: {INVITE_STATUS_TEXT[invite.status] ?? 'enviado'}
        </span>
      )}
      {(!invite || falhou) && problem && <span className="text-xs text-muted-foreground">{problem}</span>}
      {erro && (
        <p role="alert" className="w-full text-sm text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
