'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { ErrorText, inputCls } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import type { Stage } from '@/lib/prosthetics';
import type { OrderView } from '@/lib/prosthetics-server';
import { moveOrder } from '../actions';
import type { Option, OrderPrefill } from '../data';
import { LabReportView } from './lab-report';
import { OrderDetail } from './order-detail';
import { OrderForm } from './order-form';
import { SendToLab } from './send-to-lab';
import { StageBoard } from './stage-board';

type Janela = { tipo: 'novo'; prefill: OrderPrefill | null } | { tipo: 'editar' | 'ver' | 'enviar'; id: string } | null;

export interface ProstheticsViewProps {
  orders: OrderView[];
  professionals: Option[];
  labs: Option[];
  today: string;
  showCost: boolean;
  canPay: boolean;
  prefill: OrderPrefill | null;
  openId: string | null;
}

export function ProstheticsView({ orders, professionals, labs: labsIniciais, today, showCost, canPay, prefill, openId }: ProstheticsViewProps) {
  const [aba, setAba] = useState<'quadro' | 'relatorio'>('quadro');
  const [profissional, setProfissional] = useState('');
  const [lab, setLab] = useState('');
  const [paciente, setPaciente] = useState('');
  const [atrasados, setAtrasados] = useState(false);
  const [janela, setJanela] = useState<Janela>(prefill ? { tipo: 'novo', prefill } : openId ? { tipo: 'ver', id: openId } : null);
  const [novosLabs, setNovosLabs] = useState<Option[]>([]);
  const [indo, setIndo] = useState<Record<string, Stage>>({});
  const [erro, setErro] = useState('');
  const [, start] = useTransition();

  const labs = useMemo(() => [...labsIniciais, ...novosLabs.filter((n) => !labsIniciais.some((l) => l.id === n.id))].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [labsIniciais, novosLabs]);
  const visiveis = useMemo(() => {
    const q = paciente.trim().toLowerCase();
    return orders.filter((o) => !o.cancelled && (!profissional || o.professionalId === profissional) && (!lab || o.labId === lab) && (!atrasados || o.late > 0) && (!q || o.patient.toLowerCase().includes(q) || String(o.controlNumber) === q));
  }, [orders, profissional, lab, paciente, atrasados]);
  const totalAtrasados = orders.filter((o) => o.late > 0).length;
  const aberto = janela && janela.tipo !== 'novo' ? orders.find((o) => o.id === janela.id) : undefined;

  /** Um pedido antigo mostra quem já saiu da lista de profissionais ativos. */
  const profissionais = useMemo(() => {
    const mapa = new Map([...professionals.map((p) => [p.id, p.name] as const), ...orders.map((o) => [o.professionalId, o.professional] as const)]);
    return [...mapa].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [professionals, orders]);

  const soltar = (o: OrderView, to: Stage) => {
    setErro('');
    if (to === o.stage) return;
    // O envio precisa de laboratório e prazo; a instalação, de um horário. As duas abrem a janela.
    if (to === 'AT_LAB') return setJanela({ tipo: 'enviar', id: o.id });
    if (to === 'INSTALL_SCHEDULED') {
      if (o.stage !== 'RETURNED') return setErro('A instalação é marcada depois que a prótese volta do laboratório.');
      return setJanela({ tipo: 'ver', id: o.id });
    }
    setIndo((x) => ({ ...x, [o.id]: to }));
    start(async () => {
      const r = await moveOrder({ id: o.id, to }).catch(() => ({ ok: false as const, message: 'Não deu para salvar. Confira a internet e tente de novo.' }));
      setIndo(({ [o.id]: _, ...resto }) => resto);
      if (!r.ok) setErro(r.message);
      else if (to === 'RETURNED') setJanela({ tipo: 'ver', id: o.id });
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Próteses" className="flex gap-1 rounded-lg bg-surface-alt p-1">
          {(['quadro', 'relatorio'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={aba === t} onClick={() => setAba(t)} className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${aba === t ? 'bg-surface text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {t === 'quadro' ? 'Quadro' : 'Relatório por laboratório'}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setJanela({ tipo: 'novo', prefill: null })} className="btn-primary btn-md">
          <Plus className="h-4 w-4" aria-hidden="true" /> Novo pedido
        </button>
      </div>

      {aba === 'relatorio' ? (
        <LabReportView today={today} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
            <input type="search" aria-label="Filtrar por paciente" placeholder="Paciente ou nº da ficha" value={paciente} onChange={(e) => setPaciente(e.target.value)} className={`${inputCls} lg:w-56`} />
            <select aria-label="Filtrar por profissional" value={profissional} onChange={(e) => setProfissional(e.target.value)} className={`${inputCls} lg:w-52`}>
              <option value="">Todos os profissionais</option>
              {profissionais.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select aria-label="Filtrar por laboratório" value={lab} onChange={(e) => setLab(e.target.value)} className={`${inputCls} lg:w-52`}>
              <option value="">Todos os laboratórios</option>
              {labs.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
            <button
              type="button"
              aria-pressed={atrasados}
              onClick={() => setAtrasados((v) => !v)}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${atrasados ? 'border-destructive bg-destructive/10 text-destructive' : 'border-border bg-surface hover:bg-surface-alt'}`}
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Atrasados ({totalAtrasados})
            </button>
          </div>
          <ErrorText>{erro}</ErrorText>
          {orders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-12 text-center">
              <p className="font-medium">Nenhum trabalho com o laboratório ainda</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Comece por Novo pedido. Você também pode abrir o pedido pela ficha do paciente, pelo odontograma ou por um orçamento aprovado.</p>
            </div>
          ) : (
            <StageBoard orders={visiveis.map((o) => (indo[o.id] ? { ...o, stage: indo[o.id]!, late: 0 } : o))} busy={indo} onOpen={(id) => setJanela({ tipo: 'ver', id })} onDrop={soltar} />
          )}
        </>
      )}

      {janela?.tipo === 'novo' && (
        <OrderForm order={null} prefill={janela.prefill} professionals={professionals} labs={labs} showCost={showCost} onNewLab={(l) => setNovosLabs((x) => [...x, l])} onClose={() => setJanela(null)} onSaved={(id) => setJanela({ tipo: 'ver', id })} />
      )}
      {janela?.tipo === 'editar' && aberto && (
        <OrderForm order={aberto} prefill={null} professionals={profissionais} labs={labs} showCost={showCost} onNewLab={(l) => setNovosLabs((x) => [...x, l])} onClose={() => setJanela({ tipo: 'ver', id: aberto.id })} onSaved={(id) => setJanela({ tipo: 'ver', id })} />
      )}
      {janela?.tipo === 'enviar' && aberto && <SendToLab order={aberto} labs={labs} today={today} onNewLab={(l) => setNovosLabs((x) => [...x, l])} onClose={() => setJanela(null)} />}
      {janela?.tipo === 'ver' && aberto && (
        <OrderDetail key={aberto.id} order={aberto} today={today} canPay={canPay} onClose={() => setJanela(null)} onEdit={() => setJanela({ tipo: 'editar', id: aberto.id })} onSend={() => setJanela({ tipo: 'enviar', id: aberto.id })} />
      )}
    </>
  );
}
