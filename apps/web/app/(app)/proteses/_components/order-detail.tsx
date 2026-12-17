'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, MessageCircle, Pencil, Send, Trash2 } from 'lucide-react';
import { Badge, ErrorText, Field, inputCls, Modal } from '@/components/fin/ui';
import { DateField } from '@/components/ui/date-field';
import { useTransition } from '@/components/use-transition';
import { addDays, dayBR } from '@/lib/financeiro/dates';
import { formatCents } from '@/lib/financeiro/money';
import { lateText, orderTeeth, STAGE_LABEL, STAGES } from '@/lib/prosthetics';
import type { OrderView } from '@/lib/prosthetics-server';
import { cancelOrder, createLabPayable, installOptions, linkAppointment, moveOrder, notifyArrived } from '../actions';
import { OrderFiles } from './order-files';

type Resposta = { ok: true } | { ok: false; message: string };
type Agir = (fn: () => Promise<Resposta>, ok?: string, depois?: () => void) => void;
type Horario = { id: string; day: string; time: string; professional: string; procedure: string | null };

export function OrderDetail({ order: o, today, canPay, onClose, onEdit, onSend }: { order: OrderView; today: string; canPay: boolean; onClose: () => void; onEdit: () => void; onSend: () => void }) {
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [pending, start] = useTransition();
  const agir: Agir = (fn, ok, depois) =>
    start(async () => {
      setErro('');
      setAviso('');
      const r = await fn();
      if (!r.ok) return setErro(r.message);
      if (ok) setAviso(ok);
      depois?.();
    });

  return (
    <Modal open onOpenChange={(x) => !x && onClose()} size="lg" title={o.work} description={`${o.patient}, ficha nº ${o.controlNumber}`}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={o.cancelled ? 'gray' : o.late ? 'red' : o.stage === 'INSTALLED' ? 'green' : 'blue'}>{o.cancelled ? 'Cancelado' : STAGE_LABEL[o.stage]}</Badge>
          {o.late > 0 && <span className="text-sm font-medium text-destructive">{lateText(o.late)}</span>}
          <Link href={`/pacientes/${o.patientId}?aba=proteses`} className="ml-auto text-sm font-medium text-primary hover:underline">
            Abrir a ficha
          </Link>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
          <Dado rotulo="Dentes">{orderTeeth(o.teeth).replace(/^Dentes? /, '')}</Dado>
          <Dado rotulo="Profissional">{o.professional}</Dado>
          <Dado rotulo="Laboratório">{o.lab}</Dado>
          <Dado rotulo="Material">{o.material}</Dado>
          <Dado rotulo="Cor">{o.shade}</Dado>
          <Dado rotulo="Prazo combinado">{o.dueOn && dayBR(o.dueOn)}</Dado>
          {o.costCents !== null && <Dado rotulo="Custo">{formatCents(o.costCents)}</Dado>}
          {o.appointment && <Dado rotulo="Instalação">{`${dayBR(o.appointment.day)} às ${o.appointment.time}`}</Dado>}
        </dl>
        {o.notes && <p className="whitespace-pre-wrap rounded-lg bg-surface-alt px-3 py-2 text-sm">{o.notes}</p>}

        <ErrorText>{erro}</ErrorText>
        {aviso && (
          <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            {aviso}
          </p>
        )}

        {!o.cancelled && (
          <>
            {o.stage === 'RETURNED' && <Instalacao order={o} pending={pending} agir={agir} />}
            <MudarEtapa order={o} today={today} pending={pending} agir={agir} onSend={onSend} />
            {canPay && o.costCents !== null && o.labId && <ContaAPagar order={o} today={today} pending={pending} agir={agir} />}
          </>
        )}

        <OrderFiles order={o} />

        <section aria-labelledby="historico-protese">
          <h3 id="historico-protese" className="text-sm font-semibold">
            Histórico
          </h3>
          <ol className="mt-2 space-y-2 border-l border-border pl-4">
            {[...o.history].reverse().map((h, i) => (
              <li key={i} className="text-sm">
                <span className="font-medium">{STAGE_LABEL[h.stage]}</span> <span className="text-muted-foreground">em {dayBR(h.onDay)}</span>
                {h.dueOn && <span className="text-muted-foreground">, prazo {dayBR(h.dueOn)}</span>}
                {h.auto && <span className="block text-xs text-muted-foreground">O paciente compareceu à instalação.</span>}
                {h.note && <span className="block text-xs text-muted-foreground">{h.note}</span>}
              </li>
            ))}
          </ol>
        </section>

        {!o.cancelled && <Rodape order={o} pending={pending} agir={agir} onEdit={onEdit} onClose={onClose} />}
      </div>
    </Modal>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="break-words">{children || <span className="text-muted-foreground">Não informado</span>}</dd>
    </div>
  );
}

/** Voltou: marcar a instalação (horário novo ou um que já existe) e avisar o paciente. */
function Instalacao({ order: o, pending, agir }: { order: OrderView; pending: boolean; agir: Agir }) {
  const [horarios, setHorarios] = useState<Horario[]>([]);
  const carregar = useCallback(() => installOptions(o.id).catch(() => null), [o.id]);
  useEffect(() => {
    let vivo = true;
    void carregar().then((r) => {
      if (vivo && r?.ok) setHorarios(r.data);
    });
    return () => {
      vivo = false;
    };
  }, [carregar]);
  return (
    <section aria-labelledby="instalacao-protese" className="rounded-xl border border-primary/30 bg-primary/5 p-4">
      <h3 id="instalacao-protese" className="text-sm font-semibold">
        O trabalho voltou. Quer marcar a instalação?
      </h3>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={`/agenda?novo=1&paciente=${o.patientId}&profissional=${o.professionalId}&protese=${o.id}`} className="btn-primary btn-sm">
          <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Marcar na agenda
        </Link>
        {o.notifiedOn ? (
          <span className="self-center text-sm text-muted-foreground">Paciente avisado em {dayBR(o.notifiedOn)}</span>
        ) : (
          <button type="button" disabled={pending} onClick={() => agir(() => notifyArrived(o.id), 'Mensagem enviada ao paciente.')} className="btn-outline btn-sm">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> Avisar o paciente
          </button>
        )}
      </div>
      {horarios.length > 0 && (
        <div className="mt-3 border-t border-primary/20 pt-3">
          <p className="text-xs text-muted-foreground">Este paciente já tem horário marcado. Um deles é para a instalação?</p>
          <ul className="mt-1.5 space-y-1.5">
            {horarios.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {dayBR(h.day)} às {h.time}, {h.professional}
                  {h.procedure && <span className="text-muted-foreground"> ({h.procedure})</span>}
                </span>
                <button type="button" disabled={pending} onClick={() => agir(() => linkAppointment(o.id, h.id), 'Instalação agendada.')} className="btn-ghost btn-sm">
                  Usar este horário
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function MudarEtapa({ order: o, today, pending, agir, onSend }: { order: OrderView; today: string; pending: boolean; agir: Agir; onSend: () => void }) {
  const opcoes = STAGES.filter((s) => s !== o.stage && s !== 'INSTALL_SCHEDULED' && s !== 'AT_LAB');
  const [para, setPara] = useState('');
  const [dia, setDia] = useState(today);
  const [nota, setNota] = useState('');
  return (
    <section aria-labelledby="etapa-protese" className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="etapa-protese" className="text-sm font-semibold">
          Mudar a etapa
        </h3>
        {o.stage !== 'AT_LAB' && (
          <button type="button" onClick={onSend} className="btn-outline btn-sm">
            <Send className="h-4 w-4" aria-hidden="true" /> {o.history.some((h) => h.stage === 'AT_LAB') ? 'Mandar de novo ao laboratório' : 'Enviar ao laboratório'}
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Nova etapa">
          {(id) => (
            <select id={id} value={para} onChange={(e) => setPara(e.target.value)} className={inputCls}>
              <option value="">Escolha</option>
              {opcoes.map((s) => (
                <option key={s} value={s}>{STAGE_LABEL[s]}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Data">{(id) => <DateField id={id} value={dia} max={today} onChange={setDia} className={inputCls} />}</Field>
        <Field label="Observação" className="sm:col-span-2">
          {(id) => <input id={id} value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} className={inputCls} />}
        </Field>
      </div>
      <button
        type="button"
        disabled={pending || !para || !dia}
        onClick={() =>
          agir(() => moveOrder({ id: o.id, to: para, onDay: dia, note: nota }), 'Etapa alterada.', () => {
            setPara('');
            setNota('');
          })
        }
        className="btn-outline btn-sm"
      >
        Salvar etapa
      </button>
    </section>
  );
}

function ContaAPagar({ order: o, today, pending, agir }: { order: OrderView; today: string; pending: boolean; agir: Agir }) {
  const [vence, setVence] = useState(addDays(today, 30));
  if (o.payable) return <p className="text-sm text-muted-foreground">O custo já está nas contas a pagar do Financeiro.</p>;
  return (
    <section aria-labelledby="pagar-protese" className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-4">
      <h3 id="pagar-protese" className="w-full text-sm font-semibold">
        Lançar {formatCents(o.costCents ?? 0)} como conta a pagar
      </h3>
      <Field label="Vencimento">{(id) => <DateField id={id} value={vence} onChange={setVence} className={inputCls} />}</Field>
      <button type="button" disabled={pending || !vence} onClick={() => agir(() => createLabPayable(o.id, vence), 'Conta a pagar lançada no Financeiro.')} className="btn-outline btn-md">
        Lançar conta
      </button>
    </section>
  );
}

function Rodape({ order: o, pending, agir, onEdit, onClose }: { order: OrderView; pending: boolean; agir: Agir; onEdit: () => void; onClose: () => void }) {
  const [motivo, setMotivo] = useState<string | null>(null);
  if (motivo !== null) {
    return (
      <div className="space-y-3 border-t border-border pt-4">
        <Field label="Por que está cancelando?">{(id) => <input id={id} autoFocus value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} className={inputCls} />}</Field>
        <p className="text-xs text-muted-foreground">O pedido sai do quadro e continua na ficha do paciente como cancelado.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setMotivo(null)} className="btn-ghost btn-md">
            Voltar
          </button>
          <button type="button" disabled={pending} onClick={() => agir(() => cancelOrder(o.id, motivo), undefined, onClose)} className="btn-danger btn-md">
            Cancelar pedido
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4">
      <button type="button" onClick={() => setMotivo('')} className="btn-ghost btn-md text-destructive">
        <Trash2 className="h-4 w-4" aria-hidden="true" /> Cancelar pedido
      </button>
      <button type="button" onClick={onEdit} className="btn-outline btn-md">
        <Pencil className="h-4 w-4" aria-hidden="true" /> Editar
      </button>
    </div>
  );
}
