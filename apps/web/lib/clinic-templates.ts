/**
 * Os textos da clínica, fora da agenda e da cobrança, como modelos da Meta:
 * orçamento, aniversário, retorno, prótese, indicação, avaliação no Google e campanhas. Puro e testado; quem fala com a Meta e
 * com o banco é `clinic-templates-sync.ts`. As telas usam este arquivo: não importe
 * nada de `@clinicaiq/whatsapp` aqui (puxa código que só roda no servidor).
 */

export type ClinicPurpose = 'QUOTE_SENT' | 'BIRTHDAY' | 'RETURN' | 'PROSTHESIS' | 'REFERRAL' | 'REVIEW' | 'CAMPAIGN';

export const CLINIC_KEYS = ['nome', 'clinica', 'valor', 'validade', 'link', 'motivo', 'trabalho'] as const;
export type ClinicKey = (typeof CLINIC_KEYS)[number];

/** Orçamento é resposta a um pedido do paciente (utilidade). Parabéns e campanha são marketing para a Meta. */
export const CLINIC_TEMPLATE: Record<ClinicPurpose, { prefix: string; category: 'UTILITY' | 'MARKETING'; keys: readonly ClinicKey[]; required: readonly ClinicKey[] }> = {
  QUOTE_SENT: { prefix: 'dc_orcamento', category: 'UTILITY', keys: ['nome', 'clinica', 'valor', 'validade', 'link'], required: ['link'] },
  BIRTHDAY: { prefix: 'dc_aniversario', category: 'MARKETING', keys: ['nome', 'clinica'], required: [] },
  // Chamar de volta para repetir um procedimento é convite: a Meta trata como marketing.
  RETURN: { prefix: 'dc_retorno', category: 'MARKETING', keys: ['nome', 'clinica', 'motivo'], required: ['motivo'] },
  // A prótese do próprio paciente chegou: é aviso de um serviço já contratado.
  PROSTHESIS: { prefix: 'dc_protese', category: 'UTILITY', keys: ['nome', 'clinica', 'trabalho', 'link'], required: [] },
  // Agradecimento e convite para indicar de novo: a Meta trata como marketing.
  REFERRAL: { prefix: 'dc_indicacao', category: 'MARKETING', keys: ['nome', 'clinica', 'link'], required: [] },
  // Pedir avaliação é convite: a Meta trata como marketing. Sem o link não há o que fazer com a mensagem.
  REVIEW: { prefix: 'dc_avaliacao', category: 'MARKETING', keys: ['nome', 'clinica', 'link'], required: ['link'] },
  CAMPAIGN: { prefix: 'dc_campanha', category: 'MARKETING', keys: ['nome', 'clinica'], required: [] },
};

const EXEMPLOS: Record<ClinicKey, string> = {
  nome: 'Ana',
  clinica: 'Clínica Bem-Estar',
  valor: 'R$ 1.250,00',
  validade: '20/12/2026',
  link: 'https://dreamclin.com/orcamento/exemplo',
  motivo: 'Revisão da toxina',
  trabalho: 'coroa',
};

export const DEFAULT_QUOTE_TEXT =
  'Olá, {nome}! A *{clinica}* preparou o seu orçamento, no valor de *{valor}*, válido até {validade}.\n\n' +
  'Veja os detalhes e responda por este link: {link}\n\n' +
  'Se tiver alguma dúvida, é só responder esta mensagem.';

export const DEFAULT_RETURN_TEXT =
  'Olá, {nome}! Aqui é da *{clinica}*, com um lembrete: {motivo}.\n\n' +
  'Quer marcar um horário? É só responder esta mensagem.';

export const DEFAULT_PROSTHESIS_TEXT =
  'Olá, {nome}! Aqui é da *{clinica}*. A sua prótese chegou do laboratório e já podemos marcar a instalação.\n\n' +
  'Escolha o melhor horário por este link: {link}\n\n' +
  'Se preferir, é só responder esta mensagem.';

export const DEFAULT_REFERRAL_TEXT =
  'Olá, {nome}! Aqui é da *{clinica}*. Obrigado por indicar a nossa clínica. A sua confiança vale muito para a gente.\n\n' +
  'Quando quiser indicar mais alguém, é só mandar este link: {link}\n\n' +
  'Se precisar de alguma coisa, responda esta mensagem.';

export const DEFAULT_REVIEW_TEXT =
  'Olá, {nome}! Aqui é da *{clinica}*. Obrigado pela visita.\n\n' +
  'Conte como foi o seu atendimento no Google, por este link: {link}\n\n' +
  'A sua opinião ajuda quem está procurando uma clínica. Leva menos de um minuto.';

export const clinicTemplateName = (p: ClinicPurpose, version: number) => `${CLINIC_TEMPLATE[p].prefix}_${version}`;

/** A versão de um nome nosso (`dc_orcamento_3` → 3), ou null se não for nosso. */
export function clinicTemplateVersion(p: ClinicPurpose, name: string): number | null {
  const m = new RegExp(`^${CLINIC_TEMPLATE[p].prefix}_(\\d+)$`).exec(name);
  return m ? Number(m[1]) : null;
}

export type ClinicDraft = { ok: true; body: string; varKeys: ClinicKey[]; examples: string[] } | { ok: false; message: string };

/** O texto da clínica como modelo da Meta: cada {variável} vira {{n}} na ordem em que aparece. */
export function toClinicTemplate(purpose: ClinicPurpose, text: string): ClinicDraft {
  const { keys, required } = CLINIC_TEMPLATE[purpose];
  const limpo = text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!limpo) return { ok: false, message: 'Escreva o texto da mensagem.' };
  const permitidas = keys.map((k) => `{${k}}`).join(', ');
  const varKeys: ClinicKey[] = [];
  let desconhecida: string | null = null;
  const body = limpo.replace(/\{([^{}]*)\}/g, (inteira, k: string) => {
    const chave = k.trim().toLowerCase() as ClinicKey;
    if (!keys.includes(chave)) {
      desconhecida ??= inteira;
      return inteira;
    }
    varKeys.push(chave);
    return `{{${varKeys.length}}}`;
  });
  if (desconhecida) return { ok: false, message: `Variável desconhecida: ${desconhecida}. Use ${permitidas}.` };
  const falta = required.find((k) => !varKeys.includes(k));
  if (falta) return { ok: false, message: `O texto precisa ter {${falta}}.` };
  if (body.length > 1024) return { ok: false, message: 'O texto passa do tamanho que a Meta aceita (1024 caracteres).' };
  if (/^[^\p{L}\p{N}]*\{\{\d+\}\}/u.test(body) || /\{\{\d+\}\}[^\p{L}\p{N}]*$/u.test(body)) {
    return { ok: false, message: 'A Meta não aceita começar nem terminar o texto com uma variável como {nome}. Ponha uma palavra antes ou depois.' };
  }
  if (/\}\}\s*\{\{/.test(body)) return { ok: false, message: 'Ponha pelo menos uma palavra entre duas variáveis.' };
  return { ok: true, body, varKeys, examples: varKeys.map((k) => EXEMPLOS[k]) };
}

/** Os valores na ordem do modelo. A Meta recusa valor vazio ou com quebra de linha. */
export const clinicParams = (varKeys: readonly ClinicKey[], data: Partial<Record<ClinicKey, string>>): string[] =>
  varKeys.map((k) => (data[k] ?? '').replace(/\s+/g, ' ').trim() || (k === 'nome' ? 'paciente' : k === 'clinica' ? 'clínica' : '-'));

/** `varKeys` vindo do banco (jsonb), conferido. */
export const readClinicKeys = (raw: unknown): ClinicKey[] | null =>
  Array.isArray(raw) && raw.every((k) => (CLINIC_KEYS as readonly string[]).includes(k)) ? (raw as ClinicKey[]) : null;

/** O texto com um paciente de exemplo, para a prévia. */
export function previewClinicText(purpose: ClinicPurpose, text: string): string {
  const d = toClinicTemplate(purpose, text);
  return d.ok ? d.body.replace(/\{\{(\d+)\}\}/g, (m, n: string) => d.examples[Number(n) - 1] ?? m) : text;
}
