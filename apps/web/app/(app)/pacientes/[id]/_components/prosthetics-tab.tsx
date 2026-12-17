import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Badge } from '@/components/fin/ui';
import { dayBR } from '@/lib/financeiro/dates';
import { lateText, orderTeeth, STAGE_LABEL } from '@/lib/prosthetics';
import type { OrderView } from '@/lib/prosthetics-server';

/** Os trabalhos de prótese do paciente, inclusive os instalados há tempo e os cancelados. */
export function ProstheticsTab({ patientId, orders }: { patientId: string; orders: OrderView[] }) {
  const lista = [...orders].sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || b.since.localeCompare(a.since));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Trabalhos deste paciente com o laboratório.</p>
        <Link href={`/proteses?novo=1&paciente=${patientId}`} className="btn-outline btn-sm">
          <Plus className="h-4 w-4" aria-hidden="true" /> Novo pedido
        </Link>
      </div>
      {lista.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Nenhum pedido de prótese para este paciente.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface shadow-card">
          {lista.map((o) => (
            <li key={o.id}>
              <Link href={`/proteses?pedido=${o.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-surface-alt/50 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{o.work}</span>
                  {o.teeth.length > 0 && <span className="text-muted-foreground"> ({orderTeeth(o.teeth)})</span>}
                  <span className="block text-xs text-muted-foreground">
                    {[o.lab, o.professional, o.appointment ? `instalação em ${dayBR(o.appointment.day)} às ${o.appointment.time}` : `desde ${dayBR(o.since)}`].filter(Boolean).join(', ')}
                  </span>
                </span>
                {o.late > 0 && <span className="text-xs font-medium text-destructive">{lateText(o.late)}</span>}
                <Badge tone={o.cancelled ? 'gray' : o.late ? 'red' : o.stage === 'INSTALLED' ? 'green' : 'blue'}>{o.cancelled ? 'Cancelado' : STAGE_LABEL[o.stage]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
