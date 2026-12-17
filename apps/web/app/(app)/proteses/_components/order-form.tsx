'use client';

import { useState } from 'react';
import { ToothPicker } from '@/app/(app)/orcamentos/_components/tooth-picker';
import { PatientPicker } from '@/components/fin/patient-picker';
import { ErrorText, Field, inputCls, Modal, MoneyInput } from '@/components/fin/ui';
import { DateField } from '@/components/ui/date-field';
import { useTransition } from '@/components/use-transition';
import { orderTeeth, WORK_TYPES } from '@/lib/prosthetics';
import type { OrderView } from '@/lib/prosthetics-server';
import { saveOrder } from '../actions';
import type { Option, OrderPrefill } from '../data';
import { LabSelect } from './lab-select';

export function OrderForm({
  order,
  prefill,
  professionals,
  labs,
  showCost,
  onNewLab,
  onClose,
  onSaved,
}: {
  order: OrderView | null;
  prefill: OrderPrefill | null;
  professionals: Option[];
  labs: Option[];
  showCost: boolean;
  onNewLab: (l: Option) => void;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [patient, setPatient] = useState<Option | null>(order ? { id: order.patientId, name: order.patient } : (prefill?.patient ?? null));
  const [professionalId, setProfessionalId] = useState(order?.professionalId ?? prefill?.professionalId ?? (professionals.length === 1 ? professionals[0]!.id : ''));
  const [labId, setLabId] = useState(order ? (order.labId ?? '') : labs.length === 1 ? labs[0]!.id : '');
  const [workType, setWorkType] = useState(order?.workType ?? prefill?.workType ?? 'COROA');
  const [workLabel, setWorkLabel] = useState(order?.workLabel ?? prefill?.workLabel ?? '');
  const [teeth, setTeeth] = useState<number[]>(order?.teeth ?? prefill?.teeth ?? []);
  const [material, setMaterial] = useState(order?.material ?? '');
  const [shade, setShade] = useState(order?.shade ?? '');
  const [dueOn, setDueOn] = useState(order?.dueOn ?? '');
  const [cost, setCost] = useState(order?.costCents ?? 0);
  const [notes, setNotes] = useState(order?.notes ?? '');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const travado = Boolean(order?.payable);

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={order ? 'Editar pedido' : 'Novo pedido de prótese'} description={prefill?.quoteLabel ? `A partir de ${prefill.quoteLabel}.` : undefined}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setErro('');
            const r = await saveOrder({
              id: order?.id,
              patientId: patient?.id ?? '',
              professionalId,
              labId: labId || null,
              quoteItemId: patient && patient.id === prefill?.patient?.id ? prefill.quoteItemId : null,
              teeth,
              workType,
              workLabel: workLabel || null,
              material: material || null,
              shade: shade || null,
              dueOn: dueOn || null,
              notes: notes || null,
              costCents: showCost ? cost || null : undefined,
            });
            if (r.ok) onSaved(r.data.id);
            else setErro(r.message);
          });
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {order ? (
            <div>
              <span className="block text-sm font-medium">Paciente</span>
              <p className="mt-1 flex h-9 items-center text-sm">{order.patient}</p>
            </div>
          ) : (
            <PatientPicker value={patient} onChange={setPatient} />
          )}
          <Field label="Profissional">
            {(id) => (
              <select id={id} required value={professionalId} onChange={(e) => setProfessionalId(e.target.value)} className={inputCls}>
                <option value="">Escolha</option>
                {professionals.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Trabalho">
            {(id) => (
              <select id={id} value={workType} onChange={(e) => setWorkType(e.target.value)} className={inputCls}>
                {Object.entries(WORK_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            )}
          </Field>
          {workType === 'OUTRO' ? (
            <Field label="Qual trabalho?">{(id) => <input id={id} required value={workLabel} maxLength={60} onChange={(e) => setWorkLabel(e.target.value)} className={inputCls} />}</Field>
          ) : (
            <div className="hidden sm:block" />
          )}
          <div className="sm:col-span-2">
            <span className="block text-sm font-medium">Dentes</span>
            <div className="relative mt-1 flex flex-wrap items-center gap-3">
              <ToothPicker value={teeth} onChange={setTeeth} itemName="pedido de prótese" />
              <span className="text-sm text-muted-foreground">{teeth.length ? orderTeeth(teeth) : 'Nenhum escolhido'}</span>
            </div>
          </div>
          <Field label="Material" hint="Exemplo: zircônia, dissilicato, acrílico.">{(id) => <input id={id} value={material} maxLength={60} onChange={(e) => setMaterial(e.target.value)} className={inputCls} />}</Field>
          <Field label="Cor" hint="Exemplo: A2.">{(id) => <input id={id} value={shade} maxLength={30} onChange={(e) => setShade(e.target.value)} className={inputCls} />}</Field>
          <LabSelect value={labId} labs={labs} onChange={setLabId} onNew={onNewLab} />
          <Field label="Prazo combinado" hint="Pode ficar em branco até o envio.">{(id) => <DateField id={id} value={dueOn} onChange={setDueOn} className={inputCls} />}</Field>
          {showCost && (
            <Field label="Custo do laboratório" hint={travado ? 'Já virou conta a pagar. Para mudar, cancele a conta no Financeiro.' : undefined}>
              {(id) => <MoneyInput id={id} value={cost} onChange={setCost} disabled={travado} />}
            </Field>
          )}
        </div>
        <Field label="Observações para o laboratório">
          {(id) => <textarea id={id} rows={3} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} className={`${inputCls} h-auto py-2`} />}
        </Field>
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost btn-md">Cancelar</button>
          <button type="submit" disabled={pending || !patient} className="btn-primary btn-md">{pending ? 'Salvando...' : 'Salvar pedido'}</button>
        </div>
      </form>
    </Modal>
  );
}
