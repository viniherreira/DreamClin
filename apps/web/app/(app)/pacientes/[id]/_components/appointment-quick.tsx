'use client';

import { useState } from 'react';
import { useTransition } from '@/components/use-transition';
import Link from 'next/link';
import { updateAppointmentStatus } from '../../../agenda/actions';

/** Ações rápidas de um próximo agendamento na ficha: confirmar, remarcar (abre a agenda no dia) e cancelar. */
export function AppointmentQuick({ id, status, day }: { id: string; status: string; day: string }) {
  const [pending, start] = useTransition();
  const [feito, setFeito] = useState('');
  if (feito) return <span className="text-xs text-muted-foreground">{feito}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {status !== 'CONFIRMED' && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await updateAppointmentStatus(id, 'CONFIRMED');
              setFeito(r.ok ? 'Confirmado' : r.message);
            })
          }
          className="btn-ghost btn-sm"
        >
          Confirmar
        </button>
      )}
      <Link href={`/agenda?date=${day}`} className="btn-ghost btn-sm">
        Remarcar
      </Link>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          const motivo = prompt('Motivo do cancelamento (opcional):');
          if (motivo === null) return;
          start(async () => {
            const r = await updateAppointmentStatus(id, 'CANCELLED', motivo || undefined);
            setFeito(r.ok ? 'Cancelado' : r.message);
          });
        }}
        className="btn-ghost btn-sm text-destructive"
      >
        Cancelar
      </button>
    </span>
  );
}
