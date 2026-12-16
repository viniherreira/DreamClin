'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, PackagePlus, Pencil, Plus, Search, Syringe, Users } from 'lucide-react';
import { Badge, ErrorText, Field, inputCls, Modal, MoneyInput, Toggle } from '@/components/fin/ui';
import { DateField } from '@/components/ui/date-field';
import { useTransition } from '@/components/use-transition';
import { KIND_DEFAULTS, LOT_STATE_LABEL, parseQuantity, PRODUCT_KINDS, quantityText, UNITS, type LotState, type ProductKind } from '@/lib/aesthetic';
import { addDays, dayBR } from '@/lib/financeiro/dates';
import { addLot, lotTrace, saveProduct, setLotDiscarded, setProductActive, updateLot, type LotTrace } from '../actions';
import type { LotRow, ProductRow } from '../data';

const TOM: Record<LotState, 'green' | 'amber' | 'red' | 'gray'> = { OK: 'green', EXPIRING: 'amber', EXPIRED: 'red', DISCARDED: 'gray', EMPTY: 'gray' };
const numero = (cent: number | null) => (cent === null ? '' : String(cent / 100).replace('.', ','));

type Janela =
  | { tipo: 'produto'; produto: ProductRow | null }
  | { tipo: 'entrada'; produto: ProductRow }
  | { tipo: 'lote'; produto: ProductRow; lote: LotRow }
  | { tipo: 'descartar'; produto: ProductRow; lote: LotRow }
  | { tipo: 'quem'; dados: LotTrace };

export function ProductsView({ products, today, canPay }: { products: ProductRow[]; today: string; canPay: boolean }) {
  const [busca, setBusca] = useState('');
  const [inativos, setInativos] = useState(false);
  const [janela, setJanela] = useState<Janela | null>(null);
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const fechar = () => setJanela(null);

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return products.filter((p) => (inativos || p.active) && (!q || [p.name, p.brand ?? '', PRODUCT_KINDS[p.kind], ...p.lots.map((l) => l.number)].some((t) => t.toLowerCase().includes(q))));
  }, [products, busca, inativos]);
  const avisos = products.flatMap((p) => p.alerts.map((a) => ({ ...a, produto: p.name })));

  const quem = (l: LotRow) =>
    start(async () => {
      setErro('');
      const r = await lotTrace(l.id);
      if (r.ok) setJanela({ tipo: 'quem', dados: r.data });
      else setErro(r.message);
    });
  const agir = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      setErro('');
      const r = await fn();
      if (!r.ok) setErro(r.message);
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input type="search" aria-label="Buscar produto ou lote" placeholder="Produto, marca ou número do lote" value={busca} onChange={(e) => setBusca(e.target.value)} className={`${inputCls} pl-8`} />
        </div>
        {products.some((p) => !p.active) && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
          </label>
        )}
        <button type="button" onClick={() => setJanela({ tipo: 'produto', produto: null })} className="btn-primary btn-sm ml-auto">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Novo produto
        </button>
      </div>
      <ErrorText>{erro}</ErrorText>

      {avisos.length > 0 && (
        <section aria-label="Avisos" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <ul className="space-y-1.5">
            {avisos.map((a, i) => (
              <li key={i} className={`flex gap-2 ${a.tone === 'danger' ? 'text-red-800 dark:text-red-300' : 'text-amber-900 dark:text-amber-200'}`}>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  <strong className="font-semibold">{a.produto}.</strong> {a.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {products.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface px-4 py-12 text-center">
          <Syringe className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium">Nenhum produto ainda</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Cadastre a toxina, o preenchedor ou o fio que você usa e dê entrada no lote. Depois é só escolher o lote no mapa de aplicação do paciente.</p>
          <button type="button" onClick={() => setJanela({ tipo: 'produto', produto: null })} className="btn-primary btn-sm mt-4">
            Cadastrar o primeiro
          </button>
        </div>
      ) : lista.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Nada encontrado com essa busca.</p>
      ) : (
        lista.map((p) => (
          <section key={p.id} aria-labelledby={`p-${p.id}`} className={`rounded-2xl border border-border bg-surface shadow-card ${p.active ? '' : 'opacity-70'}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-4">
              <div className="mr-auto min-w-0">
                <h2 id={`p-${p.id}`} className="font-semibold">
                  {p.name} {!p.active && <Badge>Inativo</Badge>}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {[p.brand, PRODUCT_KINDS[p.kind], p.openDays === null ? 'sem prazo depois de aberto' : `vale ${p.openDays} dias depois de aberto`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <p className="text-sm sm:text-right">
                <span className="text-lg font-semibold tabular-nums">{quantityText(p.available, p.unit)}</span>
                <span className="block text-xs text-muted-foreground">para aplicar</span>
              </p>
              <div className="flex gap-1.5">
                {p.active && (
                  <button type="button" onClick={() => setJanela({ tipo: 'entrada', produto: p })} className="btn-outline btn-sm">
                    <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" /> Entrada de lote
                  </button>
                )}
                <button type="button" aria-label={`Editar ${p.name}`} onClick={() => setJanela({ tipo: 'produto', produto: p })} className="btn-ghost btn-sm">
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button type="button" disabled={pending} onClick={() => agir(() => setProductActive(p.id, !p.active))} className="btn-ghost btn-sm">
                  {p.active ? 'Inativar' : 'Reativar'}
                </button>
              </div>
            </div>
            {p.lots.length === 0 ? (
              <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">Nenhum lote. Dê entrada no primeiro para poder aplicar.</p>
            ) : (
              <div className="relative overflow-x-auto border-t border-border">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Lote</th>
                      <th className="px-2 py-2 font-medium">Situação</th>
                      <th className="px-2 py-2 font-medium">Pode usar até</th>
                      <th className="px-2 py-2 text-right font-medium">Recebido</th>
                      <th className="px-2 py-2 text-right font-medium">Usado</th>
                      <th className="px-2 py-2 text-right font-medium">Saldo</th>
                      <th className="px-4 py-2 text-right font-medium">
                        <span className="sr-only">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {p.lots.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2.5">
                          <span className="font-medium">{l.number}</span>
                          <span className="block text-xs text-muted-foreground">
                            entrou em {dayBR(l.receivedOn)}
                            {l.payable && ' · nas contas a pagar'}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <Badge tone={TOM[l.state]}>{LOT_STATE_LABEL[l.state]}</Badge>
                          {l.discardReason && <span className="block text-xs text-muted-foreground">{l.discardReason}</span>}
                        </td>
                        <td className="px-2 py-2.5">
                          {dayBR(l.lastDay)}
                          {l.openedOn && <span className="block text-xs text-muted-foreground">aberto em {dayBR(l.openedOn)}</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{quantityText(l.received, p.unit)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{quantityText(l.used, p.unit)}</td>
                        <td className="px-2 py-2.5 text-right font-medium tabular-nums">{quantityText(l.balance, p.unit)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <button type="button" disabled={pending} onClick={() => quem(l)} className="btn-ghost btn-sm">
                            <Users className="h-3.5 w-3.5" aria-hidden="true" /> Quem recebeu
                          </button>
                          <button type="button" onClick={() => setJanela({ tipo: 'lote', produto: p, lote: l })} aria-label={`Editar lote ${l.number}`} className="btn-ghost btn-sm">
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {l.state === 'DISCARDED' ? (
                            <button type="button" disabled={pending} onClick={() => agir(() => setLotDiscarded(l.id, false))} className="btn-ghost btn-sm">
                              Desfazer
                            </button>
                          ) : (
                            l.state !== 'EMPTY' && (
                              <button type="button" onClick={() => setJanela({ tipo: 'descartar', produto: p, lote: l })} className="btn-ghost btn-sm">
                                Descartar
                              </button>
                            )
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))
      )}

      {janela?.tipo === 'produto' && <ProductModal produto={janela.produto} onClose={fechar} />}
      {janela?.tipo === 'entrada' && <LotModal produto={janela.produto} today={today} canPay={canPay} onClose={fechar} />}
      {janela?.tipo === 'lote' && <EditLotModal produto={janela.produto} lote={janela.lote} today={today} onClose={fechar} />}
      {janela?.tipo === 'descartar' && <DiscardModal produto={janela.produto} lote={janela.lote} onClose={fechar} />}
      {janela?.tipo === 'quem' && <TraceModal dados={janela.dados} onClose={fechar} />}
    </>
  );
}

/** Formulário numa janela: envia, mostra o erro e fecha quando dá certo. */
function FormModal({ title, description, submit, label, onClose, children }: { title: string; description?: string; submit: () => Promise<{ ok: true } | { ok: false; message: string }>; label: string; onClose: () => void; children: React.ReactNode }) {
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={title} description={description}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setErro('');
            const r = await submit();
            if (r.ok) onClose();
            else setErro(r.message);
          });
        }}
      >
        {children}
        <ErrorText>{erro}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost btn-md">
            Cancelar
          </button>
          <button type="submit" disabled={pending} className="btn-primary btn-md">
            {pending ? 'Salvando...' : label}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ProductModal({ produto, onClose }: { produto: ProductRow | null; onClose: () => void }) {
  const [name, setName] = useState(produto?.name ?? '');
  const [brand, setBrand] = useState(produto?.brand ?? '');
  const [kind, setKind] = useState<ProductKind>(produto?.kind ?? 'TOXINA');
  const [unit, setUnit] = useState<string>(produto?.unit ?? KIND_DEFAULTS.TOXINA.unit);
  const [rende, setRende] = useState(produto ? numero(produto.yieldPerPackage) : String(KIND_DEFAULTS.TOXINA.yield));
  const [dias, setDias] = useState(produto ? (produto.openDays === null ? '' : String(produto.openDays)) : '30');
  const [baixo, setBaixo] = useState(numero(produto?.lowBalance ?? null));
  const temLote = Boolean(produto?.lots.length);

  function trocarTipo(k: ProductKind) {
    setKind(k);
    if (produto) return;
    const d = KIND_DEFAULTS[k];
    setUnit(d.unit);
    setRende(String(d.yield));
    setDias(d.openDays === null ? '' : String(d.openDays));
  }

  return (
    <FormModal
      title={produto ? 'Editar produto' : 'Novo produto'}
      label="Salvar"
      onClose={onClose}
      submit={() => saveProduct({ id: produto?.id, name, brand, kind, unit, yieldPerPackage: rende, openDays: dias.trim() ? Number(dias) : null, lowBalance: baixo })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome" className="sm:col-span-2">
          {(id) => <input id={id} required autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={inputCls} />}
        </Field>
        <Field label="Marca">{(id) => <input id={id} value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={60} className={inputCls} />}</Field>
        <Field label="Tipo">
          {(id) => (
            <select id={id} value={kind} onChange={(e) => trocarTipo(e.target.value as ProductKind)} className={inputCls}>
              {Object.entries(PRODUCT_KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Unidade" hint={temLote ? 'Não muda: o produto já tem lote.' : undefined}>
          {(id) => (
            <select id={id} value={unit} disabled={temLote} onChange={(e) => setUnit(e.target.value)} className={inputCls}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Quanto rende a embalagem" hint={`Ex.: um frasco de 100 U. Usado para sugerir a entrada.`}>
          {(id) => <input id={id} inputMode="decimal" value={rende} onChange={(e) => setRende(e.target.value)} className={inputCls} />}
        </Field>
        <Field label="Dias de validade depois de aberto" hint="Em branco, vale só a data da embalagem.">
          {(id) => <input id={id} inputMode="numeric" value={dias} onChange={(e) => setDias(e.target.value.replace(/\D/g, ''))} className={inputCls} />}
        </Field>
        <Field label={`Avisar quando o saldo ficar abaixo de (${unit})`} hint="Em branco, não avisa.">
          {(id) => <input id={id} inputMode="decimal" value={baixo} onChange={(e) => setBaixo(e.target.value)} className={inputCls} />}
        </Field>
      </div>
    </FormModal>
  );
}

export function LotModal({ produto, today, canPay, onClose }: { produto: ProductRow; today: string; canPay: boolean; onClose: () => void }) {
  const rende = produto.yieldPerPackage;
  const [number, setNumber] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [embalagens, setEmbalagens] = useState('1');
  const [quantity, setQuantity] = useState(rende ? numero(rende) : '');
  const [pagar, setPagar] = useState(false);
  const [valor, setValor] = useState(0);
  const [vence, setVence] = useState(addDays(today, 30));
  const total = parseQuantity(quantity);

  function trocarEmbalagens(v: string) {
    const n = v.replace(/\D/g, '');
    setEmbalagens(n);
    if (rende && Number(n) > 0) setQuantity(numero(rende * Number(n)));
  }

  return (
    <FormModal title="Entrada de lote" description={produto.name} label="Dar entrada" onClose={onClose} submit={() => addLot({ productId: produto.id, number, expiresOn, receivedOn, quantity, payable: pagar ? { amountCents: valor, dueDate: vence } : null })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Número do lote">{(id) => <input id={id} required autoFocus value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} className={`${inputCls} uppercase`} />}</Field>
        <Field label="Validade da embalagem">{(id) => <DateField id={id} required value={expiresOn} onChange={setExpiresOn} className={inputCls} />}</Field>
        <Field label="Data de entrada">{(id) => <DateField id={id} required max={today} value={receivedOn} onChange={setReceivedOn} className={inputCls} />}</Field>
        {rende ? (
          <Field label="Embalagens" hint={`Cada uma rende ${quantityText(rende, produto.unit)}.`}>
            {(id) => <input id={id} inputMode="numeric" value={embalagens} onChange={(e) => trocarEmbalagens(e.target.value)} className={inputCls} />}
          </Field>
        ) : null}
        <Field label={`Quantidade recebida (${produto.unit})`} hint={total ? `Entram ${quantityText(total, produto.unit)}.` : undefined}>
          {(id) => <input id={id} required inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={inputCls} />}
        </Field>
      </div>
      {canPay && (
        <div className="rounded-xl border border-border px-4 pb-1">
          <Toggle label="Criar a conta a pagar desta compra" hint="Entra em Financeiro, Contas, na categoria Materiais e insumos." checked={pagar} onChange={setPagar} />
          {pagar && (
            <div className="grid gap-4 pb-4 sm:grid-cols-2">
              <Field label="Valor da compra">{(id) => <MoneyInput id={id} value={valor} onChange={setValor} />}</Field>
              <Field label="Vencimento">{(id) => <DateField id={id} required value={vence} onChange={setVence} className={inputCls} />}</Field>
            </div>
          )}
        </div>
      )}
    </FormModal>
  );
}

function EditLotModal({ produto, lote, today, onClose }: { produto: ProductRow; lote: LotRow; today: string; onClose: () => void }) {
  const [expiresOn, setExpiresOn] = useState(lote.expiresOn);
  const [openedOn, setOpenedOn] = useState(lote.openedOn ?? '');
  const [quantity, setQuantity] = useState(numero(lote.received));
  return (
    <FormModal title={`Lote ${lote.number}`} description={produto.name} label="Salvar" onClose={onClose} submit={() => updateLot({ id: lote.id, expiresOn, openedOn: openedOn || null, quantity })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Validade da embalagem">{(id) => <DateField id={id} required value={expiresOn} onChange={setExpiresOn} className={inputCls} />}</Field>
        <Field label="Aberto em" hint="Preenchido sozinho na primeira aplicação.">
          {(id) => <DateField id={id} max={today} value={openedOn} onChange={setOpenedOn} className={inputCls} />}
        </Field>
        <Field label={`Quantidade recebida (${produto.unit})`} hint={lote.used ? `Já foram aplicados ${quantityText(lote.used, produto.unit)}.` : undefined}>
          {(id) => <input id={id} required inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={inputCls} />}
        </Field>
      </div>
    </FormModal>
  );
}

function DiscardModal({ produto, lote, onClose }: { produto: ProductRow; lote: LotRow; onClose: () => void }) {
  const [motivo, setMotivo] = useState('');
  return (
    <FormModal title={`Descartar o lote ${lote.number}?`} description={`Sobram ${quantityText(lote.balance, produto.unit)} de ${produto.name}. O lote sai da lista do mapa de aplicação e o histórico de quem recebeu continua.`} label="Descartar" onClose={onClose} submit={() => setLotDiscarded(lote.id, true, motivo)}>
      <Field label="Motivo (opcional)">{(id) => <input id={id} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} placeholder="Ex.: vencido, frasco quebrado" className={inputCls} />}</Field>
    </FormModal>
  );
}

function TraceModal({ dados, onClose }: { dados: LotTrace; onClose: () => void }) {
  const pacientes = new Set(dados.rows.map((r) => r.patientId)).size;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={`Quem recebeu o lote ${dados.number}`} description={dados.product}>
      {dados.rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Ninguém recebeu este lote ainda.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            {pacientes === 1 ? '1 paciente' : `${pacientes} pacientes`} · {quantityText(dados.rows.reduce((s, r) => s + r.quantity, 0), dados.unit)} aplicados · saldo de {quantityText(dados.balance, dados.unit)}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 font-medium">Paciente</th>
                <th className="py-2 font-medium">Quando</th>
                <th className="py-2 text-right font-medium">Quantidade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {dados.rows.map((r, i) => (
                <tr key={i}>
                  <td className="py-2">
                    <Link href={`/pacientes/${r.patientId}?aba=mapa-aplicacao`} className="font-medium hover:underline">
                      {r.patient}
                    </Link>{' '}
                    <span className="text-xs text-muted-foreground">Nº {r.controlNumber}</span>
                  </td>
                  <td className="py-2">{r.at}</td>
                  <td className="py-2 text-right tabular-nums">{quantityText(r.quantity, dados.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}
