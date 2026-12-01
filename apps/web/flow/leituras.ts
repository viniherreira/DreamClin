import 'server-only';

/**
 * Consultas de dinheiro e de leads para o assistente. Os números saem das mesmas
 * contas das telas: com o financeiro completo, de títulos e movimentos; sem
 * ele, de pagamentos e orçamentos. Nunca saem CPF, telefone nem e-mail.
 */
import { getTenantClient, type Prisma, type QuoteStatus } from '@clinicaiq/db';
import { financeEnabled } from '@/fin/flag';
import { clinicNow } from '@/lib/availability';
import { clinicDayOf } from '@/lib/tz';
import { wallDate } from './dates';
import type { Pessoa } from './pessoa';
import { fail, type Args, type Result } from './tools';

const TETO = 50;
const DIA_MS = 24 * 60 * 60_000;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
/** "R$ 1.234,56", com espaço comum. */
const reais = (cents: number) => brl.format(cents / 100).replace(/ /g, ' ');
const centavos = (v: unknown) => Math.round(Number(v) * 100);

const lista = <T>(itens: T[]) => ({ itens: itens.slice(0, TETO), total: itens.length, cortado: itens.length > TETO });

const FORMAS: Record<string, string> = {
  CASH: 'Dinheiro',
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão de crédito',
  DEBIT_CARD: 'Cartão de débito',
  BOLETO: 'Boleto',
  TRANSFER: 'Transferência',
  CHECK: 'Cheque',
  WALLET: 'Carteira do paciente',
  INSURANCE: 'Convênio',
};

async function faturamento(tenantId: string, args: Args): Promise<Result> {
  const inicio = wallDate(args.inicio ?? '');
  const fim = wallDate(args.fim ?? '');
  if (!inicio || !fim || fim < inicio) return fail('not_found', 'período inválido');
  const db = getTenantClient(tenantId);
  let linhas: { cents: number; forma: string }[];
  if (await financeEnabled(tenantId)) {
    // A mesma conta da visão geral: recebimentos não estornados, pelo dia.
    const movimentos = await db.financialTransaction.findMany({
      where: { kind: 'RECEIPT', reversedAt: null, paidOn: { gte: inicio, lt: new Date(fim.getTime() + DIA_MS) } },
      select: { signedAmount: true, methodKind: true },
    });
    linhas = movimentos.map((m) => ({ cents: centavos(m.signedAmount), forma: FORMAS[m.methodKind ?? ''] ?? 'Outra' }));
  } else {
    // `paidAt` é um instante: o dia é o de Brasília, sem horário de verão.
    const depois = new Date(fim.getTime() + DIA_MS).toISOString().slice(0, 10);
    const pagamentos = await db.payment.findMany({
      where: { paidAt: { gte: new Date(`${args.inicio}T00:00:00-03:00`), lt: new Date(`${depois}T00:00:00-03:00`) } },
      select: { amount: true, method: true },
    });
    linhas = pagamentos.map((p) => ({
      cents: centavos(p.amount),
      forma: FORMAS[p.method ?? ''] ?? (p.method?.trim() || 'Não informada'),
    }));
  }
  const porForma = new Map<string, number>();
  for (const l of linhas) porForma.set(l.forma, (porForma.get(l.forma) ?? 0) + l.cents);
  return {
    ok: true,
    data: {
      inicio: args.inicio,
      fim: args.fim,
      total: reais(linhas.reduce((s, l) => s + l.cents, 0)),
      recebimentos: linhas.length,
      porForma: [...porForma.entries()].sort((a, b) => b[1] - a[1]).map(([forma, c]) => ({ forma, total: reais(c) })),
    },
  };
}

interface Divida {
  paciente: string;
  aberto: number;
  vencido: number;
}

async function dividas(tenantId: string, pacienteId?: string): Promise<Map<string, Divida>> {
  const db = getTenantClient(tenantId);
  const filtro = pacienteId ? { patientId: pacienteId } : {};
  const conta = new Map<string, Divida>();
  const somar = (id: string, nome: string, aberto: number, vencido: number) => {
    const c = conta.get(id) ?? { paciente: nome, aberto: 0, vencido: 0 };
    c.aberto += aberto;
    c.vencido += vencido;
    conta.set(id, c);
  };

  if (await financeEnabled(tenantId)) {
    const hoje = wallDate(clinicNow().date)!;
    const titulos = await db.financialTitle.findMany({
      where: { direction: 'RECEIVABLE', status: { in: ['OPEN', 'PARTIAL'] }, patient: { deletedAt: null }, ...filtro },
      select: { amount: true, paidAmount: true, dueDate: true, patient: { select: { id: true, name: true } } },
    });
    for (const t of titulos) {
      if (!t.patient) continue;
      const aberto = Math.max(0, centavos(t.amount) - centavos(t.paidAmount));
      somar(t.patient.id, t.patient.name, aberto, t.dueDate < hoje ? aberto : 0);
    }
    return conta;
  }
  // A conta da tela de Retorno: orçamentos aprovados menos o que foi pago.
  const [orcamentos, pagamentos] = await Promise.all([
    db.quote.findMany({
      where: { status: 'ACCEPTED', patient: { active: true, deletedAt: null }, ...filtro },
      select: { total: true, patient: { select: { id: true, name: true } } },
    }),
    db.payment.findMany({
      where: { patient: { active: true, deletedAt: null }, ...filtro },
      select: { patientId: true, amount: true },
    }),
  ]);
  for (const o of orcamentos) somar(o.patient.id, o.patient.name, centavos(o.total), 0);
  for (const p of pagamentos) {
    const c = conta.get(p.patientId);
    if (c) c.aberto -= centavos(p.amount);
  }
  return conta;
}

async function saldoDevedor(tenantId: string, args: Args): Promise<Result> {
  const comVencimento = await financeEnabled(tenantId);
  const devedores = [...(await dividas(tenantId, args.pacienteId)).entries()]
    .filter(([, d]) => d.aberto > 0)
    .sort(([, a], [, b]) => b.aberto - a.aberto);
  const soma = (campo: 'aberto' | 'vencido') => reais(devedores.reduce((s, [, d]) => s + d[campo], 0));
  return {
    ok: true,
    data: {
      totalEmAberto: soma('aberto'),
      ...(comVencimento ? { totalVencido: soma('vencido') } : {}),
      ...lista(
        devedores.map(([id, d]) => ({
          pacienteId: id,
          paciente: d.paciente,
          emAberto: reais(d.aberto),
          ...(comVencimento ? { vencido: reais(d.vencido) } : {}),
        })),
      ),
    },
  };
}

const SITUACOES: Record<string, QuoteStatus> = {
  rascunho: 'DRAFT',
  enviado: 'SENT',
  visto: 'VIEWED',
  aprovado: 'ACCEPTED',
  recusado: 'REJECTED',
  vencido: 'EXPIRED',
};
const NOMES = Object.fromEntries(Object.entries(SITUACOES).map(([nome, status]) => [status, nome]));

async function buscarOrcamentos(tenantId: string, args: Args): Promise<Result> {
  if (args.situacao && !Object.hasOwn(SITUACOES, args.situacao)) return fail('not_found', 'situação desconhecida');
  const dias = args.paradosHaDias === undefined ? null : Number(args.paradosHaDias);
  if (dias !== null && !(Number.isInteger(dias) && dias >= 0)) return fail('not_found', 'número de dias inválido');
  // Aprovados num período: os dois limites juntos, no dia de Brasília.
  const periodo = args.aprovadoDe || args.aprovadoAte;
  const de = wallDate(args.aprovadoDe ?? '');
  const ate = wallDate(args.aprovadoAte ?? '');
  if (periodo && (!de || !ate || ate < de)) return fail('not_found', 'período de aprovação inválido');
  const depois = ate && new Date(ate.getTime() + DIA_MS).toISOString().slice(0, 10);
  const where: Prisma.QuoteWhereInput = {
    patient: { deletedAt: null },
    ...(args.situacao ? { status: SITUACOES[args.situacao] } : {}),
    ...(args.pacienteId ? { patientId: args.pacienteId } : {}),
    // Parado: enviado ou visto há pelo menos tantos dias, sem resposta.
    ...(dias !== null
      ? { status: { in: args.situacao ? [SITUACOES[args.situacao]] : ['SENT', 'VIEWED'] }, sentAt: { lte: new Date(Date.now() - dias * DIA_MS) } }
      : {}),
    ...(periodo
      ? {
          status: 'ACCEPTED' as const,
          acceptedAt: { gte: new Date(`${args.aprovadoDe}T00:00:00-03:00`), lt: new Date(`${depois}T00:00:00-03:00`) },
        }
      : {}),
  };
  const orcamentos = await getTenantClient(tenantId).quote.findMany({
    where,
    select: { number: true, status: true, total: true, sentAt: true, acceptedAt: true, patient: { select: { id: true, name: true } } },
    orderBy: [{ sentAt: 'asc' }, { number: 'asc' }],
    take: 500,
  });
  return {
    ok: true,
    data: {
      valor: reais(orcamentos.reduce((s, o) => s + centavos(o.total), 0)),
      ...lista(
        orcamentos.map((o) => ({
          numero: o.number,
          pacienteId: o.patient.id,
          paciente: o.patient.name,
          situacao: NOMES[o.status],
          total: reais(centavos(o.total)),
          enviadoEm: o.sentAt ? clinicDayOf(o.sentAt) : null,
          aprovadoEm: o.acceptedAt ? clinicDayOf(o.acceptedAt) : null,
        })),
      ),
    },
  };
}

async function listarLeads(tenantId: string, args: Args, pessoa: Pessoa): Promise<Result> {
  const desde = args.desde ? wallDate(args.desde) : null;
  if (args.desde && !desde) return fail('not_found', 'data inválida');
  const leads = await getTenantClient(tenantId).lead.findMany({
    where: {
      deletedAt: null,
      wonAt: null,
      lostAt: null,
      ...(desde ? { createdAt: { gte: new Date(`${args.desde}T00:00:00-03:00`) } } : {}),
      ...(pessoa.soOsMeusLeads ? { OR: [{ assignedToId: pessoa.userId }, { assignedToId: null }] } : {}),
    },
    select: {
      name: true,
      createdAt: true,
      stage: { select: { name: true } },
      assignedTo: { select: { name: true } },
      conversations: { select: { messages: { select: { direction: true, at: true }, orderBy: { at: 'desc' }, take: 1 } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  const itens = leads.map((l) => {
    // Sem resposta: a última mensagem de alguma conversa é do contato.
    const semResposta = l.conversations.some((c) => c.messages[0]?.direction === 'INBOUND');
    return {
      nome: l.name,
      etapa: l.stage.name,
      responsavel: l.assignedTo?.name ?? null,
      chegouEm: l.createdAt.toISOString().slice(0, 10),
      semResposta,
    };
  });
  const escolhidos = String(args.semResposta) === 'true' ? itens.filter((i) => i.semResposta) : itens;
  return { ok: true, data: lista(escolhidos) };
}

export const CONSULTAS: Record<string, (tenantId: string, args: Args, pessoa: Pessoa) => Promise<Result>> = {
  faturamento,
  saldo_devedor: saldoDevedor,
  buscar_orcamentos: buscarOrcamentos,
  listar_leads: listarLeads,
};
