'use client';

import { useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type Announcements } from '@dnd-kit/core';
import { GripVertical, Paperclip } from 'lucide-react';
import { boardKeyboardCoordinates } from '@/app/(crm)/crm/_components/keyboard-coordinates';
import { dayBR } from '@/lib/financeiro/dates';
import { lateText, orderTeeth, STAGE_LABEL, STAGES, type Stage } from '@/lib/prosthetics';
import type { OrderView } from '@/lib/prosthetics-server';

const COR: Record<Stage, string> = { TO_SEND: 'bg-slate-400', AT_LAB: 'bg-amber-500', TRY_IN: 'bg-violet-500', RETURNED: 'bg-sky-500', INSTALL_SCHEDULED: 'bg-blue-600', INSTALLED: 'bg-emerald-500' };

export function StageBoard({ orders, busy, onOpen, onDrop }: { orders: OrderView[]; busy: Record<string, Stage>; onOpen: (id: string) => void; onDrop: (o: OrderView, to: Stage) => void }) {
  const [ativo, setAtivo] = useState<OrderView | null>(null);
  // No celular, segurar um instante pega o cartão; passar o dedo continua rolando o quadro.
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }));
  const nome = (id: string | number) => orders.find((o) => `card:${o.id}` === id)?.patient ?? 'Pedido';
  const etapa = (d: unknown) => STAGE_LABEL[(d as { stageId: Stage }).stageId];
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Pegou o pedido de ${nome(active.id)}. Use as setas para escolher a etapa e Espaço para soltar.`,
    onDragOver: ({ over }) => (over ? `Sobre ${etapa(over.data.current)}.` : 'Fora do quadro.'),
    onDragEnd: ({ over }) => (over ? `Solto em ${etapa(over.data.current)}.` : 'Solto fora do quadro. Nada mudou.'),
    onDragCancel: () => 'Cancelado. Nada mudou.',
  };

  return (
    <DndContext
      id="proteses-quadro"
      sensors={sensors}
      accessibility={{ announcements, screenReaderInstructions: { draggable: 'Para mover o pedido, pressione Espaço. As setas trocam de etapa. Espaço solta, Esc cancela.' } }}
      onDragStart={({ active }) => setAtivo(orders.find((o) => `card:${o.id}` === active.id) ?? null)}
      onDragCancel={() => setAtivo(null)}
      onDragEnd={({ active, over }) => {
        setAtivo(null);
        const o = orders.find((x) => `card:${x.id}` === active.id);
        const to = over?.data.current?.stageId as Stage | undefined;
        if (o && to) onDrop(o, to);
      }}
    >
      <div className="relative overflow-x-auto pb-3">
        <div className="flex min-w-max gap-3">
          {STAGES.map((s) => (
            <Coluna key={s} stage={s} orders={orders.filter((o) => o.stage === s)} busy={busy} onOpen={onOpen} />
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {ativo && (
          <div className="w-64">
            <Cartao order={ativo} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Coluna({ stage, orders, busy, onOpen }: { stage: Stage; orders: OrderView[]; busy: Record<string, Stage>; onOpen: (id: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${stage}`, data: { stageId: stage } });
  return (
    <section ref={setNodeRef} aria-labelledby={`etapa-${stage}`} className={`flex w-[17rem] shrink-0 flex-col rounded-2xl border p-2 ${isOver ? 'border-primary bg-primary/5' : 'border-border bg-surface-alt/50'}`}>
      <h2 id={`etapa-${stage}`} className="flex items-center gap-2 px-1.5 pb-2 pt-1 text-sm font-semibold">
        <span className={`h-2 w-2 rounded-full ${COR[stage]}`} aria-hidden="true" />
        {STAGE_LABEL[stage]}
        <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{orders.length}</span>
      </h2>
      <ul className="min-h-24 flex-1 space-y-2">
        {orders.map((o) => (
          <li key={o.id}>
            <Arrastavel order={o} disabled={Boolean(busy[o.id])} onOpen={onOpen} />
          </li>
        ))}
      </ul>
      {stage === 'INSTALLED' && <p className="px-1.5 pt-2 text-xs text-muted-foreground">Instalados nos últimos 90 dias. Os mais antigos ficam na ficha do paciente.</p>}
    </section>
  );
}

function Arrastavel({ order, disabled, onOpen }: { order: OrderView; disabled: boolean; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({ id: `card:${order.id}`, disabled, data: { lead: { id: order.id, stageId: order.stage } } });
  return (
    <div ref={setNodeRef} {...listeners} className={`cursor-grab ${isDragging ? 'opacity-40' : disabled ? 'opacity-60' : ''}`}>
      <Cartao
        order={order}
        onOpen={() => onOpen(order.id)}
        alca={
          <button type="button" ref={setActivatorNodeRef} {...attributes} aria-label={`Mover o pedido de ${order.patient}`} className="-mr-1 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <GripVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        }
      />
    </div>
  );
}

function Cartao({ order: o, onOpen, alca }: { order: OrderView; onOpen?: () => void; alca?: React.ReactNode }) {
  const atrasado = o.late > 0;
  return (
    <article className={`rounded-xl border p-3 text-sm shadow-card ${atrasado ? 'border-destructive bg-destructive/10' : 'border-border bg-surface'}`}>
      <div className="flex items-start justify-between gap-1">
        <button type="button" onClick={onOpen} className="min-w-0 text-left font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
          <span className="line-clamp-2">{o.patient}</span>
        </button>
        {alca}
      </div>
      <p className="mt-1">{o.work}</p>
      {o.teeth.length > 0 && <p className="text-xs text-muted-foreground">{orderTeeth(o.teeth)}</p>}
      <p className="mt-1.5 truncate text-xs text-muted-foreground">{o.lab ?? 'Sem laboratório'}</p>
      <p className="truncate text-xs text-muted-foreground">{o.professional}</p>
      {atrasado && <p className="mt-2 text-xs font-semibold text-destructive">{lateText(o.late)}</p>}
      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {o.appointment
            ? `${dayBR(o.appointment.day)} às ${o.appointment.time}`
            : o.dueOn && (o.stage === 'AT_LAB' || o.stage === 'TO_SEND')
              ? `Prazo ${dayBR(o.dueOn)}`
              : `Desde ${dayBR(o.since)}`}
        </span>
        {o.files > 0 && (
          <span className="inline-flex items-center gap-1">
            <Paperclip className="h-3 w-3" aria-hidden="true" />
            {o.files}
            <span className="sr-only"> {o.files === 1 ? 'anexo' : 'anexos'}</span>
          </span>
        )}
      </div>
    </article>
  );
}
