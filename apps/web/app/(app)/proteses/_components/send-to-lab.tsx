'use client';

import { useState } from 'react';
import { ErrorText, Field, inputCls, Modal } from '@/components/fin/ui';
import { DateField } from '@/components/ui/date-field';
import { useTransition } from '@/components/use-transition';
import type { OrderView } from '@/lib/prosthetics-server';
import { moveOrder } from '../actions';
import type { Option } from '../data';
import { LabSelect } from './lab-select';

/** Cada ida ao laboratório tem o prazo dela. */
export function SendToLab({ order, labs, today, onNewLab, onClose }: { order: OrderView; labs: Option[]; today: string; onNewLab: (l: Option) => void; onClose: () => void }) {
  const jaFoi = order.history.some((h) => h.stage === 'AT_LAB');
  const [labId, setLabId] = useState(order.labId ?? '');
  // Na volta ao laboratório, o prazo antigo já passou: pede o novo.
  const [dueOn, setDueOn] = useState(!jaFoi && order.dueOn && order.dueOn >= today ? order.dueOn : '');
  const [onDay, setOnDay] = useState(today);
  const [note, setNote] = useState('');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={jaFoi ? 'Mandar de novo ao laboratório' : 'Enviar ao laboratório'} description={`${order.work}, ${order.patient}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setErro('');
            const r = await moveOrder({ id: order.id, to: 'AT_LAB', labId: labId || null, dueOn: dueOn || null, onDay, note });
            if (r.ok) onClose();
            else setErro(r.message);
          });
        }}
      >
        <LabSelect value={labId} labs={labs} onChange={setLabId} onNew={onNewLab} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Enviado em">{(id) => <DateField id={id} value={onDay} max={today} onChange={setOnDay} className={inputCls} />}</Field>
          <Field label="Prazo combinado">{(id) => <DateField id={id} value={dueOn} min={onDay || undefined} onChange={setDueOn} className={inputCls} />}</Field>
        </div>
        <Field label="Observação" hint={jaFoi ? 'O que precisa ser ajustado nesta volta.' : undefined}>
          {(id) => <input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={inputCls} />}
        </Field>
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost btn-md">Cancelar</button>
          <button type="submit" disabled={pending} className="btn-primary btn-md">{pending ? 'Salvando...' : 'Enviar'}</button>
        </div>
      </form>
    </Modal>
  );
}
