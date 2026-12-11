import 'server-only';

/**
 * Consultas de dinheiro e de leads para o assistente. Os números saem das mesmas
 * contas das telas: com o financeiro completo, de títulos e movimentos; sem
 * ele, de pagamentos e orçamentos. O que sai vai ao provedor do modelo: valores
 * em centavos, só o primeiro nome, e nunca CPF, telefone nem e-mail.
 */
import { getTenantClient, type Prisma, type QuoteStatus } from '@clinicaiq/db';
import { financeEnabled } from '@/fin/flag';
import { clinicNow } from '@/lib/availability';
import { clinicDayOf } from '@/lib/tz';
import { wallDate } from './dates';
import type { Pessoa } from './pessoa';
import { primeiroNome } from './primeiro-nome';
import { fail, type Args, type Result } from './tools';

const TETO = 50;
const DIA_MS = 24 * 60 * 60_000;

const centavos = (v: unknown) => Math.round(Number(v) * 100);

/** Os primeiros `TETO`, com o total de verdade quando a consulta já veio cortada. */
const lista = <T>(itens: T[], total = itens.length) => ({ itens: itens.slice(0, TETO), total, cortado: total > TETO });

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
      totalCentavos: linhas.reduce((s, l) => s + l.cents, 0),
      recebimentos: linhas.length,
      porForma: [...porForma.entries()].sort((a, b) => b[1] - a[1]).map(([forma, totalCentavos]) => ({ forma, totalCentavos })),
    },
  };
}

interface Divida {
  paciente: string;
  numero: number;
  aberto: number;
  vencido: number;
}

const PACIENTE = { id: true, name: true, controlNumber: true } as const;

async function dividas(tenantId: string, pacienteId?: string): Promise<Map<string, Divida>> {
  const db = getTenantClient(tenantId);
  const filtro = pacienteId ? { patientId: pacienteId } : {};
  const conta = new Map<string, Divida>();
  const somar = (p: { id: string; name: string; controlNumber: number }, aberto: number, vencido: number) => {
    const c = conta.get(p.id) ?? { paciente: primeiroNome(p.name), numero: p.controlNumber, aberto: 0, vencido: 0 };
    c.aberto += aberto;
    c.vencido += vencido;
    conta.set(p.id, c);
  };

  if (await financeEnabled(tenantId)) {
    const hoje = wallDate(clinicNow().date)!;
    const titulos = await db.financialTitle.findMany({
      where: { direction: 'RECEIVABLE', status: { in: ['OPEN', 'PARTIAL'] }, patient: { deletedAt: null }, ...filtro },
      select: { amount: true, paidAmount: true, dueDate: true, patient: { select: PACIENTE } },
    });
    for (const t of titulos) {
      if (!t.patient) continue;
      const aberto = Math.max(0, centavos(t.amount) - centavos(t.paidAmount));
      somar(t.patient, aberto, t.dueDate < hoje ? aberto : 0);
    }
    return conta;
  }
  // A conta da tela de Retorno: orçamentos aprovados menos o que foi pago.
  const [orcamentos, pagamentos] = await Promise.all([
    db.quote.findMany({
      where: { status: 'ACCEPTED', patient: { active: true, deletedAt: null }, ...filtro },
      select: { total: true, patient: { select: PACIENTE } },
    }),
    db.payment.findMany({
      where: { patient: { active: true, deletedAt: null }, ...filtro },
      select: { patientId: true, amount: true },
    }),
  ]);
  for (const o of orcamentos) somar(o.patient, centavos(o.total), 0);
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
  const soma = (campo: 'aberto' | 'vencido') => devedores.reduce((s, [, d]) => s + d[campo], 0);
  return {
    ok: true,
    data: {
      totalEmAbertoCentavos: soma('aberto'),
      ...(comVencimento ? { totalVencidoCentavos: soma('vencido') } : {}),
      ...lista(
        devedores.map(([id, d]) => ({
          pacienteId: id,
          pacienteNumero: d.numero,
          paciente: d.paciente,
          emAbertoCentavos: d.aberto,
          ...(comVencimento ? { vencidoCentavos: d.vencido } : {}),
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
  const db = getTenantClient(tenantId);
  // A soma e a contagem saem do banco: valem para tudo, não só para o que cabe na lista.
  const [tudo, orcamentos] = await Promise.all([
    db.quote.aggregate({ where, _sum: { total: true }, _count: { _all: true } }),
    db.quote.findMany({
      where,
      select: { number: true, status: true, total: true, sentAt: true, acceptedAt: true, patient: { select: PACIENTE } },
      orderBy: [{ sentAt: 'asc' }, { number: 'asc' }],
      take: TETO,
    }),
  ]);
  return {
    ok: true,
    data: {
      valorCentavos: centavos(tudo._sum?.total ?? 0),
      ...lista(
        orcamentos.map((o) => ({
          numero: o.number,
          pacienteId: o.patient.id,
          pacienteNumero: o.patient.controlNumber,
          paciente: primeiroNome(o.patient.name),
          situacao: NOMES[o.status],
          totalCentavos: centavos(o.total),
          enviadoEm: o.sentAt ? clinicDayOf(o.sentAt) : null,
          aprovadoEm: o.acceptedAt ? clinicDayOf(o.acceptedAt) : null,
        })),
        tudo._count?._all ?? 0,
      ),
    },
  };
}

/** A regra da aba "sem resposta" das conversas: esperando a equipe, e não recusada. */
const SEM_RESPOSTA = { status: { not: 'DECLINED' }, awaitingReply: true } satisfies Prisma.ConversationWhereInput;

async function listarLeads(tenantId: string, args: Args, pessoa: Pessoa): Promise<Result> {
  // O dia é o do relógio da clínica: Brasília, sem horário de verão.
  if (args.desde && !wallDate(args.desde)) return fail('not_found', 'data inválida');
  const where: Prisma.LeadWhereInput = {
    deletedAt: null,
    wonAt: null,
    lostAt: null,
    ...(args.desde ? { createdAt: { gte: new Date(`${args.desde}T00:00:00-03:00`) } } : {}),
    ...(String(args.semResposta) === 'true' ? { conversations: { some: SEM_RESPOSTA } } : {}),
    ...(pessoa.soOsMeusLeads ? { OR: [{ assignedToId: pessoa.userId }, { assignedToId: null }] } : {}),
  };
  const db = getTenantClient(tenantId);
  const [total, leads] = await Promise.all([
    db.lead.count({ where }),
    db.lead.findMany({
      where,
      select: {
        id: true,
        name: true,
        createdAt: true,
        stage: { select: { name: true } },
        assignedTo: { select: { name: true } },
        conversations: { where: SEM_RESPOSTA, select: { id: true }, take: 1 },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: TETO,
    }),
  ]);
  return {
    ok: true,
    data: lista(
      leads.map((l) => ({
        id: l.id,
        nome: primeiroNome(l.name),
        etapa: l.stage.name,
        responsavel: l.assignedTo ? primeiroNome(l.assignedTo.name) : null,
        chegouEm: clinicDayOf(l.createdAt),
        semResposta: l.conversations.length > 0,
      })),
      total,
    ),
  };
}

export const CONSULTAS: Record<string, (tenantId: string, args: Args, pessoa: Pessoa) => Promise<Result>> = {
  faturamento,
  saldo_devedor: saldoDevedor,
  buscar_orcamentos: buscarOrcamentos,
  listar_leads: listarLeads,
};
