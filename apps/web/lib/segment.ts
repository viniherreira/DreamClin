/**
 * O tipo da clínica (spec 2026-12-15). Puro: cadastro, menu, telas, gravações,
 * documentos e mensagens perguntam aqui o que aparece e como se escreve.
 * Ninguém compara o tipo direto na tela: usa `hasFeature` ou `term`.
 *
 * Trocar o tipo só esconde. Nada é apagado, e tudo volta se a clínica voltar.
 */

export type Segment = 'ODONTOLOGIA' | 'ESTETICA';

export const SEGMENTS: readonly Segment[] = ['ODONTOLOGIA', 'ESTETICA'];

export const SEGMENT_INFO: Record<Segment, { name: string; description: string }> = {
  ODONTOLOGIA: { name: 'Odontologia', description: 'Consultório ou clínica odontológica.' },
  ESTETICA: { name: 'Estética', description: 'Harmonização, estética facial e corporal, dermatologia estética.' },
};

/** O que cada tipo tem só para si. O que não está aqui é dos dois. */
const FEATURES = {
  odontograma: 'ODONTOLOGIA',
  protese: 'ODONTOLOGIA',
  avaliacao_estetica: 'ESTETICA',
  mapa_aplicacao: 'ESTETICA',
  produtos_lotes: 'ESTETICA',
  pacotes_sessoes: 'ESTETICA',
  antes_depois: 'ESTETICA',
} as const satisfies Record<string, Segment>;

export type SegmentFeature = keyof typeof FEATURES;

export const hasFeature = (segment: Segment, feature: SegmentFeature): boolean => FEATURES[feature] === segment;

export const isSegmentFeature = (v: unknown): v is SegmentFeature => typeof v === 'string' && Object.hasOwn(FEATURES, v);

/** A frase de quem tentou abrir ou gravar algo do outro tipo. */
export const otherSegmentMessage = (feature: SegmentFeature): string =>
  FEATURES[feature] === 'ODONTOLOGIA'
    ? 'Essa função é das clínicas de odontologia.'
    : 'Essa função é das clínicas de estética.';

/** Cada par é [Odontologia, Estética]. */
const TERMS = {
  clinica_exemplo: ['Ex: Clínica Odonto Silva', 'Ex: Clínica Bella Derme'],
  profissional_conselho: ['CRO', 'CRM'],
  especialidade_exemplo: ['Ex: Ortodontia', 'Ex: Harmonização facial'],
  item_local: ['Dente / região', 'Região'],
  item_local_de: ['Dente ou região de', 'Região de'],
  item_duplicar: ['Duplicar (outro dente)', 'Duplicar (outra região)'],
  procedimentos_exemplo: ['implante, clareamento, aparelho', 'botox, preenchimento, laser'],
  mensagem_exemplo: ['Oi, vi o anúncio do implante', 'Oi, vi o anúncio do botox'],
  palavras_exemplo: ['implante, protese, dente fixo', 'botox, toxina, rugas'],
  promocao_exemplo: ['Promoção de clareamento', 'Promoção de limpeza de pele'],
  tratamento_exemplo: ['clareamento', 'limpeza de pele'],
  orcamento_nota: ['Ex.: tratamento em 4 sessões; a coroa é feita depois do canal.', 'Ex: cuidados antes da sessão, prazo de início, etc.'],
  evolucao_exemplo: [
    'O que foi feito nesta sessão? Ex: Restauração em resina no 36, anestesia infiltrativa, sem intercorrências...',
    'O que foi feito nesta sessão? Ex: Toxina na testa e na glabela, 20 U, sem intercorrências...',
  ],
  evolucao_busca: ['Buscar no texto ou pelo número do dente', 'Buscar no texto'],
  campo_exemplo: ['usa aparelho? time do coração?', 'usa protetor solar? time do coração?'],
  recursos_lista: ['sala, cadeira, equipamento (laser, ultrassom)', 'sala, maca, equipamento (laser, ultrassom)'],
  imagem_exemplo: ['Ex: RX panorâmica inicial, foto do sorriso antes', 'Ex: foto do rosto antes da primeira sessão'],
  prontuario_frase: ['Anamnese, evoluções, odontograma e imagens', 'Anamnese, evoluções e imagens'],
  prontuario_lista: ['anamnese, evoluções, odontograma, imagens', 'anamnese, evoluções, imagens'],
  registro_exemplo: ['CRO-SP 12345', 'CRM-SP 12345'],
  anestesia: ['Já teve reação a anestesia (odontológica ou geral)?', 'Já teve reação a anestesia (local ou geral)?'],
  contrato_titulo: ['Contrato de prestação de serviços odontológicos', 'Contrato de prestação de serviços de estética'],
  tratamento: ['tratamento odontológico', 'tratamento estético'],
  convenio_exemplo: ['Ex.: Convênio Odonto, Crediário', 'Ex.: Cartão presente, Crediário'],
  procedimento_exemplo: ['Implante', 'Botox'],
} as const satisfies Record<string, readonly [string, string]>;

export type SegmentTerm = keyof typeof TERMS;

export const SEGMENT_TERMS = Object.keys(TERMS) as SegmentTerm[];

export const term = (segment: Segment, key: SegmentTerm): string => TERMS[key][segment === 'ESTETICA' ? 1 : 0];

/** Os endereços do site usam minúsculas: `?segmento=estetica`. */
export function parseSegment(value: unknown): Segment | null {
  const v = typeof value === 'string' ? value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase() : '';
  return (SEGMENTS as readonly string[]).includes(v) ? (v as Segment) : null;
}

export const segmentSlug = (s: Segment) => s.toLowerCase();

// ─── Conselho do profissional ────────────────────────────────────────────────

/** Valor do campo "Outro": a clínica escreve o nome do conselho. */
export const OTHER_COUNCIL = 'OUTRO';
/** Registro antigo, escrito num campo só, que não dá para separar com certeza: a clínica pode deixar como está. */
export const KEEP_COUNCIL = 'MANTER';

export interface CouncilOption {
  value: string;
  label: string;
}

const COUNCILS: Record<Segment, readonly CouncilOption[]> = {
  ODONTOLOGIA: [
    { value: 'CRO', label: 'CRO (Odontologia)' },
    { value: 'CRM', label: 'CRM (Medicina)' },
    { value: 'CRFA', label: 'CRFa (Fonoaudiologia)' },
    { value: OTHER_COUNCIL, label: 'Outro' },
  ],
  ESTETICA: [
    { value: 'CRM', label: 'CRM (Medicina)' },
    { value: 'CRO', label: 'CRO (Harmonização orofacial)' },
    { value: 'CRBM', label: 'CRBM (Biomedicina)' },
    { value: 'COREN', label: 'COREN (Enfermagem)' },
    { value: 'CREFITO', label: 'CREFITO (Fisioterapia)' },
    { value: OTHER_COUNCIL, label: 'Outro' },
  ],
};

export const councilsOf = (segment: Segment): readonly CouncilOption[] => COUNCILS[segment];

export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

export interface CouncilData {
  council: string;
  councilNumber: string;
  councilUf: string;
}

/** O texto que sai nos documentos: "CRO-SP 12345". */
export const formatRegistration = (c: CouncilData): string => `${c.council}-${c.councilUf} ${c.councilNumber}`;

/** Lê o texto antigo ("CRO-SP 12345", "CRO/SP: 12.345") nos três campos, quando dá para ter certeza. */
export function parseRegistration(text: string | null | undefined): CouncilData | null {
  const m = (text ?? '').trim().match(/^([A-Za-z]{3,10})\s*[-/ ]\s*([A-Za-z]{2})\s*[-:/ ]?\s*(?:n[ºo.]*\s*)?([\dA-Za-z][\dA-Za-z.\-/]*)$/);
  if (!m) return null;
  const councilUf = m[2].toUpperCase();
  if (!(UFS as readonly string[]).includes(councilUf) || !/\d/.test(m[3])) return null;
  return { council: m[1].toUpperCase(), councilUf, councilNumber: m[3] };
}

/**
 * Confere os três campos do formulário. Número e UF em branco querem dizer "sem
 * registro"; um sem o outro é erro, porque o documento sairia incompleto.
 */
export function readCouncil(input: { council?: string; councilOther?: string; councilNumber?: string; councilUf?: string }):
  | { ok: true; value: CouncilData | null }
  | { ok: false; field: 'council' | 'councilNumber' | 'councilUf'; message: string } {
  const councilNumber = (input.councilNumber ?? '').trim();
  const councilUf = (input.councilUf ?? '').trim().toUpperCase();
  const escolhido = (input.council ?? '').trim();
  if (!councilNumber && !councilUf) return { ok: true, value: null };
  const council = (escolhido === OTHER_COUNCIL ? (input.councilOther ?? '') : escolhido).trim().toUpperCase();
  if (!council) return { ok: false, field: 'council', message: 'Escolha o conselho.' };
  if (!councilNumber) return { ok: false, field: 'councilNumber', message: 'Informe o número do registro.' };
  if (!(UFS as readonly string[]).includes(councilUf)) return { ok: false, field: 'councilUf', message: 'Escolha a UF.' };
  return { ok: true, value: { council, councilNumber, councilUf } };
}

const SPECIALTIES: Record<Segment, readonly string[]> = {
  ODONTOLOGIA: [
    'Clínica geral', 'Endodontia', 'Ortodontia', 'Implantodontia', 'Periodontia', 'Prótese dentária',
    'Odontopediatria', 'Cirurgia bucomaxilofacial', 'Dentística', 'Harmonização orofacial',
  ],
  ESTETICA: [
    'Harmonização facial', 'Estética facial', 'Estética corporal', 'Dermatologia estética', 'Capilar',
    'Depilação a laser', 'Cirurgia plástica', 'Pós-operatório',
  ],
};

/** Sugestões: o campo continua livre para a clínica escrever outra. */
export const specialtiesOf = (segment: Segment): readonly string[] => SPECIALTIES[segment];

// ─── Catálogo inicial de procedimentos ───────────────────────────────────────

export interface CatalogCategory {
  name: string;
  color: string;
  procedures: readonly { name: string; minutes: number }[];
}

const CATALOG: Record<Segment, readonly CatalogCategory[]> = {
  ODONTOLOGIA: [
    { name: 'Odontologia Clínica', color: '#3B82F6', procedures: [
      { name: 'Avaliação', minutes: 30 },
      { name: 'Limpeza', minutes: 45 },
      { name: 'Restauração em resina', minutes: 60 },
      { name: 'Raspagem', minutes: 60 },
      { name: 'Urgência', minutes: 30 },
    ] },
    { name: 'Endodontia', color: '#F59E0B', procedures: [{ name: 'Tratamento de canal', minutes: 90 }] },
    { name: 'Ortodontia', color: '#10B981', procedures: [
      { name: 'Instalação de aparelho', minutes: 90 },
      { name: 'Manutenção de aparelho', minutes: 30 },
    ] },
    { name: 'Implantes e Próteses', color: '#8B5CF6', procedures: [
      { name: 'Implante', minutes: 90 },
      { name: 'Coroa', minutes: 60 },
      { name: 'Prótese removível', minutes: 60 },
    ] },
    { name: 'Odontologia Estética', color: '#06B6D4', procedures: [
      { name: 'Clareamento', minutes: 60 },
      { name: 'Faceta', minutes: 90 },
    ] },
    { name: 'Cirurgia', color: '#EF4444', procedures: [{ name: 'Extração', minutes: 60 }] },
    { name: 'Outros', color: '#64748B', procedures: [] },
  ],
  ESTETICA: [
    { name: 'Avaliação', color: '#3B82F6', procedures: [{ name: 'Avaliação estética', minutes: 45 }, { name: 'Revisão', minutes: 20 }] },
    { name: 'Injetáveis', color: '#EC4899', procedures: [
      { name: 'Toxina botulínica: testa', minutes: 30 },
      { name: 'Toxina botulínica: glabela', minutes: 30 },
      { name: 'Toxina botulínica: pés de galinha', minutes: 30 },
      { name: 'Preenchimento labial', minutes: 60 },
      { name: 'Preenchimento de mandíbula', minutes: 60 },
      { name: 'Bioestimulador de colágeno', minutes: 60 },
      { name: 'Skinbooster', minutes: 45 },
      { name: 'Fios de sustentação', minutes: 90 },
    ] },
    { name: 'Estética Facial', color: '#F59E0B', procedures: [
      { name: 'Limpeza de pele', minutes: 60 },
      { name: 'Peeling', minutes: 45 },
      { name: 'Microagulhamento', minutes: 60 },
    ] },
    { name: 'Laser', color: '#EF4444', procedures: [
      { name: 'Laser facial', minutes: 45 },
      { name: 'Depilação a laser', minutes: 30 },
    ] },
    { name: 'Estética Corporal', color: '#8B5CF6', procedures: [
      { name: 'Criolipólise', minutes: 60 },
      { name: 'Drenagem linfática', minutes: 60 },
      { name: 'Massagem modeladora', minutes: 60 },
    ] },
    { name: 'Outros', color: '#64748B', procedures: [] },
  ],
};

/** Categorias e procedimentos com que a clínica nova começa. Os preços ficam em branco. */
export const initialCatalog = (segment: Segment): readonly CatalogCategory[] => CATALOG[segment];
