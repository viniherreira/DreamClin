import { healthOf, SAUDES, SAUDE_LABEL, type Health, type Saude } from './platform-health';
import { SITUACAO_LABEL, SITUACOES, type ClinicView, type Situacao } from './platform-stats';
import { PRODUCT_INFO, PRODUCTS, TIERS, type Product, type Tier } from './products';

/**
 * A lista de clínicas do painel: busca, filtros, ordem, páginas e o CSV.
 * Tudo em memória, sobre o que `loadPlatformOverview` já leu: são centenas de
 * clínicas, não milhões, e assim a busca e a ordem valem para todas as colunas.
 */

export type ClinicRowView = ClinicView & { health: Health };

export const ORDENS = ['nome', 'criada', 'situacao', 'mensalidade', 'usuarios', 'pacientes', 'consultas', 'leads', 'uso', 'saude'] as const;
export type Ordem = (typeof ORDENS)[number];

export const POR_PAGINA = 25;

export interface ClinicQuery {
  q: string;
  situacao: Situacao | null;
  produto: Product | null;
  tamanho: Tier | null;
  saude: Saude | null;
  ordem: Ordem;
  dir: 'asc' | 'desc';
  pagina: number;
}

export const QUERY_PADRAO: ClinicQuery = {
  q: '',
  situacao: null,
  produto: null,
  tamanho: null,
  saude: null,
  ordem: 'criada',
  dir: 'desc',
  pagina: 1,
};

type Params = Record<string, string | string[] | undefined>;

function um(sp: Params, k: string): string {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v) ?? '';
}

function deLista<T extends string>(lista: readonly T[], v: string): T | null {
  return (lista as readonly string[]).includes(v) ? (v as T) : null;
}

export function parseClinicQuery(sp: Params): ClinicQuery {
  const pagina = Number.parseInt(um(sp, 'pagina'), 10);
  return {
    q: um(sp, 'q').trim().slice(0, 100),
    situacao: deLista(SITUACOES, um(sp, 'situacao')),
    produto: deLista(PRODUCTS, um(sp, 'produto')),
    tamanho: deLista(TIERS, um(sp, 'tamanho')),
    saude: deLista(SAUDES, um(sp, 'saude')),
    ordem: deLista(ORDENS, um(sp, 'ordem')) ?? QUERY_PADRAO.ordem,
    dir: um(sp, 'dir') === 'asc' ? 'asc' : um(sp, 'dir') === 'desc' ? 'desc' : QUERY_PADRAO.dir,
    pagina: Number.isFinite(pagina) && pagina > 0 ? pagina : 1,
  };
}

/** A query como parâmetros da URL, sem o que já é o padrão. */
export function queryString(q: ClinicQuery, muda: Partial<ClinicQuery> = {}): string {
  const final = { ...q, ...muda };
  // Mudar filtro, busca ou ordem volta para a primeira página.
  if (!('pagina' in muda)) final.pagina = 1;
  const p = new URLSearchParams();
  if (final.q) p.set('q', final.q);
  if (final.situacao) p.set('situacao', final.situacao);
  if (final.produto) p.set('produto', final.produto);
  if (final.tamanho) p.set('tamanho', final.tamanho);
  if (final.saude) p.set('saude', final.saude);
  if (final.ordem !== QUERY_PADRAO.ordem || final.dir !== QUERY_PADRAO.dir) {
    p.set('ordem', final.ordem);
    p.set('dir', final.dir);
  }
  if (final.pagina > 1) p.set('pagina', String(final.pagina));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Sem acento e em minúsculas, para "clinica" achar "Clínica". */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const ORDEM_SITUACAO = new Map(SITUACOES.map((s, i) => [s, i]));

function valor(c: ClinicRowView, o: Ordem): number | string {
  switch (o) {
    case 'nome':
      return normalizar(c.name);
    case 'criada':
      return c.createdAt.getTime();
    case 'situacao':
      return ORDEM_SITUACAO.get(c.situacao) ?? 99;
    case 'mensalidade':
      return c.monthlyCents ?? -1;
    case 'usuarios':
      return c.activeUsers;
    case 'pacientes':
      return c.patients;
    case 'consultas':
      return c.appointments30d;
    case 'leads':
      return c.leads;
    case 'uso':
      return c.lastActivityAt?.getTime() ?? 0;
    case 'saude':
      return c.health.score ?? -1;
  }
}

export function withHealth(clinics: readonly ClinicView[], now: Date): ClinicRowView[] {
  return clinics.map((c) => ({ ...c, health: healthOf(c, now) }));
}

/** Filtra e ordena, sem paginar (o CSV leva tudo o que o filtro mostra). */
export function filterClinics(rows: readonly ClinicRowView[], q: ClinicQuery): ClinicRowView[] {
  const termo = normalizar(q.q);
  const filtradas = rows.filter(
    (c) =>
      (!q.situacao || c.situacao === q.situacao) &&
      (!q.produto || c.product === q.produto) &&
      (!q.tamanho || c.subscription?.tier === q.tamanho) &&
      (!q.saude || c.health.saude === q.saude) &&
      (!termo ||
        normalizar([c.name, c.city ?? '', c.state ?? ''].join(' ')).includes(termo) ||
        c.id === q.q),
  );
  const sinal = q.dir === 'asc' ? 1 : -1;
  return filtradas.sort((a, b) => {
    const va = valor(a, q.ordem);
    const vb = valor(b, q.ordem);
    if (va < vb) return -1 * sinal;
    if (va > vb) return 1 * sinal;
    return normalizar(a.name) < normalizar(b.name) ? -1 : 1;
  });
}

export function paginate<T>(rows: readonly T[], pagina: number, porPagina = POR_PAGINA) {
  const paginas = Math.max(1, Math.ceil(rows.length / porPagina));
  const atual = Math.min(Math.max(1, pagina), paginas);
  return { rows: rows.slice((atual - 1) * porPagina, atual * porPagina), pagina: atual, paginas, total: rows.length };
}

/**
 * Uma célula do CSV. Aspas dobradas, e o texto que começa com = + - @ ganha um
 * apóstrofo na frente: o nome da clínica é digitado por ela, e a planilha não
 * pode ler "=HYPERLINK(...)" como fórmula.
 */
export function celulaCsv(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const TIER_NOME: Record<Tier, string> = { ESSENCIAL: 'Essencial', PROFISSIONAL: 'Profissional', CLINICA: 'Clínica' };

const dataCsv = (d: Date | null) => (d ? new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10) : '');
const reais = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));

/** CSV com ponto e vírgula e BOM, que o Excel em português abre direto. */
export function clinicsCsv(rows: readonly ClinicRowView[]): string {
  const cab = [
    'ID',
    'Clínica',
    'Cidade',
    'UF',
    'Criada em',
    'Situação',
    'Produto',
    'Tamanho',
    'Prazo (meses)',
    'Mensalidade (R$)',
    'Usuários',
    'Profissionais',
    'Pacientes',
    'Consultas 30 dias',
    'Leads',
    'WhatsApp',
    'Último uso',
    'Saúde',
    'Nota de saúde',
  ];
  const linhas = rows.map((c) => [
    c.id,
    c.name,
    c.city,
    c.state,
    dataCsv(c.createdAt),
    SITUACAO_LABEL[c.situacao],
    c.product ? PRODUCT_INFO[c.product].name : '',
    c.subscription ? TIER_NOME[c.subscription.tier] : '',
    c.subscription?.termMonths ?? '',
    reais(c.monthlyCents),
    c.activeUsers,
    c.professionals,
    c.patients,
    c.appointments30d,
    c.leads,
    c.whatsappConnected ? 'Sim' : 'Não',
    dataCsv(c.lastActivityAt),
    SAUDE_LABEL[c.health.saude],
    c.health.score,
  ]);
  return '﻿' + [cab, ...linhas].map((l) => l.map(celulaCsv).join(';')).join('\r\n') + '\r\n';
}
