import { addDays, dayBR, daysBetween, type Day } from './financeiro/dates';

/**
 * Regras da clínica de estética: ficha de avaliação, produtos e lotes e mapa
 * de aplicação. Puro: a ficha, as ações, o PDF e os testes leem daqui.
 *
 * Quantidade de produto é contada em centésimos (2,5 U = 250) para a soma dos
 * pontos bater com a baixa do lote sem sobra de conta com vírgula.
 */

// ─── Ficha de avaliação ──────────────────────────────────────────────────────

export const PHOTOTYPES = [
  { value: 1, label: 'I', hint: 'Muito clara, sempre queima e nunca bronzeia' },
  { value: 2, label: 'II', hint: 'Clara, queima fácil e bronzeia pouco' },
  { value: 3, label: 'III', hint: 'Morena clara, queima e bronzeia aos poucos' },
  { value: 4, label: 'IV', hint: 'Morena, queima pouco e bronzeia fácil' },
  { value: 5, label: 'V', hint: 'Morena escura, raramente queima' },
  { value: 6, label: 'VI', hint: 'Negra, não queima' },
] as const;

export const SKIN_TYPES = { NORMAL: 'Normal', SECA: 'Seca', OLEOSA: 'Oleosa', MISTA: 'Mista', SENSIVEL: 'Sensível' } as const;
export type SkinType = keyof typeof SKIN_TYPES;

export const GLOGAU = [
  { value: 1, label: 'I', hint: 'Sem rugas' },
  { value: 2, label: 'II', hint: 'Rugas ao movimentar o rosto' },
  { value: 3, label: 'III', hint: 'Rugas em repouso' },
  { value: 4, label: 'IV', hint: 'Rugas em todo o rosto' },
] as const;

export const INTEREST_AREAS = [
  'Testa', 'Glabela', 'Pés de galinha', 'Olheiras', 'Nariz', 'Maçã do rosto', 'Bigode chinês', 'Lábios', 'Queixo',
  'Contorno do rosto', 'Papada', 'Pescoço', 'Colo', 'Mãos', 'Braços', 'Abdômen', 'Flancos', 'Glúteos', 'Coxas', 'Cabelo', 'Manchas', 'Acne e cicatrizes',
] as const;

/** "Testa, glabela e pés de galinha": o texto que vai no item do orçamento e do plano. */
export function regionsLabel(regions: readonly string[]): string {
  const l = INTEREST_AREAS.filter((a) => regions.includes(a)).map((a, i) => (i ? a.toLowerCase() : a));
  return l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l.at(-1)}`;
}

/** Lê de volta o que `regionsLabel` escreveu; outro texto qualquer não vira região. */
export function parseRegions(text: string): string[] {
  const achadas = INTEREST_AREAS.filter((a) => text.toLowerCase().includes(a.toLowerCase()));
  return regionsLabel(achadas) === text.trim() ? achadas : [];
}

export const CONTRAINDICATIONS = [
  { key: 'gestacao', label: 'Gestação ou amamentação' },
  { key: 'isotretinoina', label: 'Uso de isotretinoína' },
  { key: 'anticoagulante', label: 'Uso de anticoagulante' },
  { key: 'autoimune', label: 'Doença autoimune' },
  { key: 'herpes', label: 'Herpes de repetição' },
  { key: 'queloide', label: 'Tendência a queloide' },
  { key: 'alergia', label: 'Alergias' },
  { key: 'outra', label: 'Outra contraindicação' },
] as const;

export type ContraindicationKey = (typeof CONTRAINDICATIONS)[number]['key'];
export type Contraindications = Partial<Record<ContraindicationKey, string>>;

/** Lê o que está gravado (ou veio da tela) e fica só com as chaves que existem. */
export function readContraindications(v: unknown): Contraindications {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const bruto = v as Record<string, unknown>;
  const out: Contraindications = {};
  for (const { key } of CONTRAINDICATIONS) if (typeof bruto[key] === 'string') out[key] = (bruto[key] as string).trim().slice(0, 200);
  return out;
}

/** Os alertas do topo da ficha e da janela do agendamento. */
export function contraindicationAlerts(v: unknown): { key: string; text: string }[] {
  const c = readContraindications(v);
  return CONTRAINDICATIONS.filter(({ key }) => c[key] !== undefined).map(({ key, label }) => ({ key, text: c[key] ? `${label}: ${c[key]}` : label }));
}

const romano = (lista: readonly { value: number; label: string }[], v: number | null | undefined) => lista.find((x) => x.value === v)?.label ?? null;
export const phototypeLabel = (v: number | null | undefined) => romano(PHOTOTYPES, v);
export const glogauLabel = (v: number | null | undefined) => romano(GLOGAU, v);
export const skinTypeLabel = (v: string | null | undefined) => SKIN_TYPES[v as SkinType] ?? null;

// ─── Produtos e lotes ────────────────────────────────────────────────────────

export const PRODUCT_KINDS = {
  TOXINA: 'Toxina botulínica',
  ACIDO_HIALURONICO: 'Ácido hialurônico',
  BIOESTIMULADOR: 'Bioestimulador',
  FIO: 'Fio',
  ENZIMA: 'Enzima',
  OUTRO: 'Outro',
} as const;
export type ProductKind = keyof typeof PRODUCT_KINDS;
export const isProductKind = (v: unknown): v is ProductKind => typeof v === 'string' && v in PRODUCT_KINDS;

export const UNITS = ['U', 'mL', 'seringa', 'fio', 'ampola', 'mg'] as const;

/** O que cada tipo sugere ao cadastrar: unidade, rendimento e validade depois de aberto. */
export const KIND_DEFAULTS: Record<ProductKind, { unit: (typeof UNITS)[number]; yield: number; openDays: number | null }> = {
  TOXINA: { unit: 'U', yield: 100, openDays: 30 },
  ACIDO_HIALURONICO: { unit: 'mL', yield: 1, openDays: 30 },
  BIOESTIMULADOR: { unit: 'mL', yield: 1, openDays: 30 },
  FIO: { unit: 'fio', yield: 1, openDays: null },
  ENZIMA: { unit: 'mL', yield: 10, openDays: 30 },
  OUTRO: { unit: 'mL', yield: 1, openDays: 30 },
};

export const LOT_WARNING_DAYS = 30;

/** Lê "2,5", "1.250,75" ou "2.5" em centésimos; nulo quando não é quantidade válida. */
export function parseQuantity(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v.trim()) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 9_999_999) return null;
  const cent = Math.round(n * 100);
  // Mais de duas casas mudaria o que a pessoa escreveu: melhor recusar.
  return Math.abs(cent - n * 100) > 1e-6 ? null : cent;
}

/** Decimal do banco, número ou texto do Prisma em centésimos. */
export const toCentesimos = (v: unknown): number => Math.round(Number(v ?? 0) * 100);
export const quantityNumber = (cent: number): number => cent / 100;
export const quantityText = (cent: number, unit: string): string => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(cent / 100)} ${pluralUnit(unit, cent)}`;

function pluralUnit(unit: string, cent: number): string {
  return cent > 100 && ['seringa', 'fio', 'ampola'].includes(unit) ? `${unit}s` : unit;
}

export interface LotInfo {
  expiresOn: Day;
  openedOn: Day | null;
  discarded: boolean;
  /** Em centésimos. */
  received: number;
  used: number;
}

export const lotBalance = (l: Pick<LotInfo, 'received' | 'used'>): number => Math.max(0, l.received - l.used);

/** O último dia em que o lote pode ser usado: o da embalagem ou o prazo depois de aberto, o que vier antes. */
export function lotLastDay(l: Pick<LotInfo, 'expiresOn' | 'openedOn'>, openDays: number | null): Day {
  if (!l.openedOn || openDays === null) return l.expiresOn;
  const aberto = addDays(l.openedOn, openDays);
  return aberto < l.expiresOn ? aberto : l.expiresOn;
}

export type LotState = 'OK' | 'EXPIRING' | 'EXPIRED' | 'DISCARDED' | 'EMPTY';
export const LOT_STATE_LABEL: Record<LotState, string> = { OK: 'Em uso', EXPIRING: 'Vence em breve', EXPIRED: 'Vencido', DISCARDED: 'Descartado', EMPTY: 'Acabou' };

export function lotState(l: LotInfo, openDays: number | null, today: Day): LotState {
  if (l.discarded) return 'DISCARDED';
  if (lotBalance(l) === 0) return 'EMPTY';
  const dias = daysBetween(today, lotLastDay(l, openDays));
  if (dias < 0) return 'EXPIRED';
  return dias <= LOT_WARNING_DAYS ? 'EXPIRING' : 'OK';
}

/** Por que este lote não pode ser aplicado hoje, ou nulo quando pode. */
export function lotBlocked(l: LotInfo, openDays: number | null, today: Day): string | null {
  const s = lotState(l, openDays, today);
  if (s === 'DISCARDED') return 'foi descartado';
  if (s === 'EMPTY') return 'não tem mais saldo';
  if (s !== 'EXPIRED') return null;
  const fim = lotLastDay(l, openDays);
  return fim === l.expiresOn ? `venceu em ${dayBR(fim)}` : `passou do prazo depois de aberto em ${dayBR(fim)}`;
}

export interface ProductAlert {
  tone: 'danger' | 'warn';
  text: string;
}

/** Os avisos de um produto: lote vencido com saldo, vencendo em 30 dias e saldo baixo. */
export function productAlerts(p: { openDays: number | null; lowBalance: number | null; unit: string; lots: (LotInfo & { number: string })[] }, today: Day): ProductAlert[] {
  const out: ProductAlert[] = [];
  let bom = 0;
  for (const l of p.lots) {
    const s = lotState(l, p.openDays, today);
    if (s === 'EXPIRED') out.push({ tone: 'danger', text: `Lote ${l.number} ${lotBlocked(l, p.openDays, today)} e ainda tem ${quantityText(lotBalance(l), p.unit)}. Descarte o que sobrou.` });
    if (s === 'EXPIRING') {
      const fim = lotLastDay(l, p.openDays);
      const dias = daysBetween(today, fim);
      out.push({ tone: 'warn', text: `Lote ${l.number} vence ${dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : `em ${dias} dias`} (${dayBR(fim)}) e tem ${quantityText(lotBalance(l), p.unit)}.` });
    }
    if (s === 'OK' || s === 'EXPIRING') bom += lotBalance(l);
  }
  if (p.lowBalance !== null && p.lots.length > 0 && bom < p.lowBalance) {
    out.push({ tone: 'warn', text: bom === 0 ? 'Sem saldo para aplicar.' : `Saldo baixo: ${quantityText(bom, p.unit)}.` });
  }
  return out;
}

// ─── Mapa de aplicação ───────────────────────────────────────────────────────

export const VIEWS = {
  FACE_FRONT: 'Rosto de frente',
  FACE_RIGHT: 'Perfil direito',
  FACE_LEFT: 'Perfil esquerdo',
  BODY_FRONT: 'Corpo de frente',
  BODY_BACK: 'Corpo de costas',
} as const;
export type MapView = keyof typeof VIEWS;
export const VIEW_KEYS = Object.keys(VIEWS) as MapView[];
export const isMapView = (v: unknown): v is MapView => typeof v === 'string' && v in VIEWS;

export const PLANES = { INTRADERMICO: 'Intradérmico', SUBCUTANEO: 'Subcutâneo', SUPRAPERIOSTEAL: 'Supraperiosteal', INTRAMUSCULAR: 'Intramuscular' } as const;
export type Plane = keyof typeof PLANES;
export const TECHNIQUES = { AGULHA: 'Agulha', CANULA: 'Cânula' } as const;
export type Technique = keyof typeof TECHNIQUES;

/** Os centros das regiões em cada desenho (0 a 1000), para sugerir o nome ao clicar. `lado`: tem direito e esquerdo. */
const REGIONS: Record<Exclude<MapView, 'FACE_LEFT'>, readonly { name: string; x: number; y: number; lado?: boolean }[]> = {
  FACE_FRONT: [
    { name: 'Testa', x: 500, y: 225 }, { name: 'Testa', x: 360, y: 235 }, { name: 'Testa', x: 640, y: 235 },
    { name: 'Glabela', x: 500, y: 345 },
    { name: 'Têmpora', x: 245, y: 340, lado: true }, { name: 'Têmpora', x: 755, y: 340, lado: true },
    { name: 'Sobrancelha', x: 365, y: 350, lado: true }, { name: 'Sobrancelha', x: 635, y: 350, lado: true },
    { name: 'Pés de galinha', x: 260, y: 400, lado: true }, { name: 'Pés de galinha', x: 740, y: 400, lado: true },
    { name: 'Olheira', x: 370, y: 440, lado: true }, { name: 'Olheira', x: 630, y: 440, lado: true },
    { name: 'Nariz', x: 500, y: 470 }, { name: 'Nariz', x: 500, y: 550 },
    { name: 'Maçã do rosto', x: 295, y: 510, lado: true }, { name: 'Maçã do rosto', x: 705, y: 510, lado: true },
    { name: 'Bigode chinês', x: 385, y: 605, lado: true }, { name: 'Bigode chinês', x: 615, y: 605, lado: true },
    { name: 'Lábio superior', x: 500, y: 635 }, { name: 'Lábio inferior', x: 500, y: 685 },
    { name: 'Masseter', x: 265, y: 650, lado: true }, { name: 'Masseter', x: 735, y: 650, lado: true },
    { name: 'Contorno do rosto', x: 335, y: 745, lado: true }, { name: 'Contorno do rosto', x: 665, y: 745, lado: true },
    { name: 'Queixo', x: 500, y: 765 }, { name: 'Papada', x: 500, y: 835 }, { name: 'Pescoço', x: 500, y: 920 },
  ],
  FACE_RIGHT: [
    { name: 'Testa', x: 700, y: 235 }, { name: 'Glabela', x: 735, y: 335 }, { name: 'Têmpora', x: 560, y: 330 },
    { name: 'Pés de galinha', x: 600, y: 400 }, { name: 'Olheira', x: 680, y: 440 }, { name: 'Nariz', x: 790, y: 480 },
    { name: 'Maçã do rosto', x: 590, y: 500 }, { name: 'Bigode chinês', x: 695, y: 600 }, { name: 'Lábio superior', x: 765, y: 620 },
    { name: 'Lábio inferior', x: 760, y: 670 }, { name: 'Queixo', x: 740, y: 755 }, { name: 'Masseter', x: 510, y: 640 },
    { name: 'Contorno do rosto', x: 600, y: 750 }, { name: 'Papada', x: 640, y: 815 }, { name: 'Pescoço', x: 510, y: 890 },
  ],
  BODY_FRONT: [
    { name: 'Colo', x: 500, y: 210 }, { name: 'Ombro', x: 330, y: 205, lado: true }, { name: 'Ombro', x: 670, y: 205, lado: true },
    { name: 'Braço', x: 270, y: 300, lado: true }, { name: 'Braço', x: 730, y: 300, lado: true },
    { name: 'Axila', x: 350, y: 255, lado: true }, { name: 'Axila', x: 650, y: 255, lado: true },
    { name: 'Mama', x: 430, y: 270, lado: true }, { name: 'Mama', x: 570, y: 270, lado: true },
    { name: 'Abdômen', x: 500, y: 370 }, { name: 'Abdômen inferior', x: 500, y: 450 },
    { name: 'Flanco', x: 390, y: 395, lado: true }, { name: 'Flanco', x: 610, y: 395, lado: true },
    { name: 'Antebraço', x: 225, y: 410, lado: true }, { name: 'Antebraço', x: 775, y: 410, lado: true },
    { name: 'Mão', x: 190, y: 510, lado: true }, { name: 'Mão', x: 810, y: 510, lado: true },
    { name: 'Coxa', x: 415, y: 600, lado: true }, { name: 'Coxa', x: 585, y: 600, lado: true },
    { name: 'Joelho', x: 420, y: 720, lado: true }, { name: 'Joelho', x: 580, y: 720, lado: true },
    { name: 'Perna', x: 425, y: 830, lado: true }, { name: 'Perna', x: 575, y: 830, lado: true },
  ],
  BODY_BACK: [
    { name: 'Nuca', x: 500, y: 160 }, { name: 'Costas', x: 500, y: 250 }, { name: 'Lombar', x: 500, y: 390 },
    { name: 'Ombro', x: 330, y: 205, lado: true }, { name: 'Ombro', x: 670, y: 205, lado: true },
    { name: 'Braço', x: 270, y: 300, lado: true }, { name: 'Braço', x: 730, y: 300, lado: true },
    { name: 'Flanco', x: 390, y: 395, lado: true }, { name: 'Flanco', x: 610, y: 395, lado: true },
    { name: 'Antebraço', x: 225, y: 410, lado: true }, { name: 'Antebraço', x: 775, y: 410, lado: true },
    { name: 'Glúteo', x: 435, y: 490, lado: true }, { name: 'Glúteo', x: 565, y: 490, lado: true },
    { name: 'Posterior da coxa', x: 420, y: 620, lado: true }, { name: 'Posterior da coxa', x: 580, y: 620, lado: true },
    { name: 'Panturrilha', x: 425, y: 800, lado: true }, { name: 'Panturrilha', x: 575, y: 800, lado: true },
  ],
};

/**
 * O nome da região mais próxima do clique. De frente, o lado esquerdo do
 * desenho é o direito do paciente; de costas, os lados coincidem.
 */
export function regionAt(view: MapView, x: number, y: number): string {
  const px = view === 'FACE_LEFT' ? 1000 - x : x;
  const lista = REGIONS[view === 'FACE_LEFT' ? 'FACE_RIGHT' : view];
  const r = lista.reduce((m, c) => (Math.hypot(c.x - px, c.y - y) < Math.hypot(m.x - px, m.y - y) ? c : m));
  if (view === 'FACE_RIGHT' || view === 'FACE_LEFT') return `${r.name} (${view === 'FACE_RIGHT' ? 'lado direito' : 'lado esquerdo'})`;
  if (!r.lado) return r.name;
  const direita = view === 'BODY_BACK' ? x > 500 : x < 500;
  return `${r.name} (${direita ? 'lado direito' : 'lado esquerdo'})`;
}

export interface MapPoint {
  view: MapView;
  shape: 'POINT' | 'AREA';
  x: number;
  y: number;
  radius: number | null;
  region: string | null;
  productName: string;
  lotId: string | null;
  lotNumber: string | null;
  /** Em centésimos. */
  quantity: number;
  unit: string;
  plane: string | null;
  technique: string | null;
  note: string | null;
}

/** Quanto sai de cada lote, na ordem em que aparecem no mapa. */
export function usageByLot(points: readonly Pick<MapPoint, 'lotId' | 'lotNumber' | 'productName' | 'quantity' | 'unit'>[]) {
  const m = new Map<string, { lotId: string | null; lotNumber: string | null; productName: string; unit: string; quantity: number; points: number }>();
  for (const p of points) {
    const k = chaveLote(p);
    const cur = m.get(k);
    if (cur) {
      cur.quantity += p.quantity;
      cur.points += 1;
    } else m.set(k, { lotId: p.lotId, lotNumber: p.lotNumber, productName: p.productName, unit: p.unit, quantity: p.quantity, points: 1 });
  }
  return [...m.values()];
}

export const pointDetail = (p: Pick<MapPoint, 'plane' | 'technique'>): string =>
  [PLANES[p.plane as Plane], TECHNIQUES[p.technique as Technique]?.toLowerCase()].filter(Boolean).join(', ');

/** O texto que a conclusão do mapa escreve na evolução: produto, lote e o total em cada região. */
export function evolutionFromMap(title: string, points: readonly MapPoint[], notes?: string | null): string {
  const linhas = [`Mapa de aplicação: ${title}.`];
  for (const u of usageByLot(points)) {
    const regioes = new Map<string, number>();
    for (const p of points) if (p.lotId === u.lotId && p.productName === u.productName && p.lotNumber === u.lotNumber) regioes.set(p.region ?? 'Sem região', (regioes.get(p.region ?? 'Sem região') ?? 0) + p.quantity);
    linhas.push(`${u.productName}${u.lotNumber ? `, lote ${u.lotNumber}` : ''}: ${quantityText(u.quantity, u.unit)} no total. ${[...regioes].map(([r, q]) => `${r}: ${quantityText(q, u.unit)}`).join('; ')}.`);
  }
  if (notes?.trim()) linhas.push(notes.trim());
  return linhas.join('\n').slice(0, 4000);
}

/** Cores dos pontos, uma por produto e lote, na ordem em que aparecem. Todas legíveis com número branco. */
export const POINT_COLORS = ['#1d4ed8', '#c2410c', '#15803d', '#7c3aed', '#be185d', '#0f766e', '#92400e', '#334155'] as const;
const chaveLote = (p: Pick<MapPoint, 'lotId' | 'lotNumber' | 'productName'>) => p.lotId ?? `${p.productName}|${p.lotNumber ?? ''}`;
export function pointColors(points: readonly Pick<MapPoint, 'lotId' | 'lotNumber' | 'productName'>[]): string[] {
  const ordem = [...new Set(points.map(chaveLote))];
  return points.map((p) => POINT_COLORS[ordem.indexOf(chaveLote(p)) % POINT_COLORS.length]);
}

/** As regiões de um desenho, sem repetir, para marcar sem precisar clicar (teclado). */
export function regionsOf(view: MapView): { name: string; x: number; y: number }[] {
  const out = new Map<string, { name: string; x: number; y: number }>();
  for (const r of REGIONS[view === 'FACE_LEFT' ? 'FACE_RIGHT' : view]) {
    const x = view === 'FACE_LEFT' ? 1000 - r.x : r.x;
    const name = regionAt(view, x, r.y);
    if (!out.has(name)) out.set(name, { name, x, y: r.y });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
