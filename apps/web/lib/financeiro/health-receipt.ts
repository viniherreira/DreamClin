import { isValidCPF, onlyDigits } from '../document';
import { dayBR, type Day } from './dates';

/**
 * Receita Saúde em lote: o arquivo que o profissional importa no Carnê-Leão
 * Web para emitir os recibos do mês de uma vez.
 *
 * Formato conferido em 18/12/2026 no Manual do Receita Saúde, versão 2.1,
 * pergunta 24 ("É possível emitir vários Recibos simultaneamente?"), da Receita
 * Federal: CSV com ponto e vírgula, até 1000 linhas, 16 campos por linha, na
 * ordem do exemplo da página 25:
 * 31/07/2025;R01.001.001;231;250,00;;Sessão …;PF;12345678900;12345678900;;;;;S;98765432100;BR123-F
 * https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/manuais/orientacao-tributaria/receita-saude-2.1.pdf
 *
 * O manual não fala de cabeçalho (o exemplo não tem) nem de codificação: o
 * arquivo sai sem cabeçalho e sem acento, que é igual em qualquer codificação.
 *
 * Puro e testado em `health-receipt.test.ts`.
 */

export const RECEITA_SAUDE_MANUAL =
  'https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/manuais/orientacao-tributaria/receita-saude-2.1.pdf';

export const MAX_LINES = 1000;
export const MAX_REGISTRY = 15;

/** As únicas ocupações que o arquivo aceita (manual 2.1, pergunta 24). */
export const HEALTH_OCCUPATIONS = [
  { code: '225', label: 'Médico', service: 'Atendimento medico', councils: ['CRM'] },
  { code: '226', label: 'Dentista', service: 'Atendimento odontologico', councils: ['CRO'] },
  { code: '230', label: 'Fonoaudiólogo', service: 'Atendimento de fonoaudiologia', councils: ['CRFA', 'CREFONO'] },
  { code: '231', label: 'Fisioterapeuta', service: 'Atendimento de fisioterapia', councils: ['CREFITO'] },
  { code: '232', label: 'Terapeuta ocupacional', service: 'Atendimento de terapia ocupacional', councils: [] },
  { code: '255', label: 'Psicólogo', service: 'Atendimento de psicologia', councils: ['CRP'] },
] as const satisfies readonly { code: string; label: string; service: string; councils: readonly string[] }[];

export const isHealthOccupation = (v: unknown): v is string => HEALTH_OCCUPATIONS.some((o) => o.code === v);

/** Sugestão pela sigla do conselho; a pessoa confere e salva. */
export function guessOccupation(council: string | null | undefined): string | null {
  const c = (council ?? '').trim().toUpperCase();
  return HEALTH_OCCUPATIONS.find((o) => (o.councils as readonly string[]).includes(c))?.code ?? null;
}

export interface ReceiptPerson {
  name: string;
  cpf: string | null;
}

/** Um recebimento do mês, como vem do banco. */
export interface ReceiptInput {
  id: string;
  code: number;
  /** Vários meios do mesmo recebimento (PIX + cartão) são um recibo só. */
  groupId: string | null;
  paidOn: Day;
  cents: number;
  reversed: boolean;
  professionalId: string | null;
  patient: (ReceiptPerson & { id: string }) | null;
  /** Responsável financeiro do paciente, quando é outra pessoa. */
  payer: ReceiptPerson | null;
  /** Empresa ou convênio que pagou, quando não foi o paciente. */
  company: string | null;
  /** IN: dinheiro que ficou guardado na carteira. OUT: conta paga com o saldo da carteira. */
  wallet: 'IN' | 'OUT' | null;
  insurance: boolean;
  visitOn: Day | null;
}

export interface ReceiptLine {
  ids: string[];
  paidOn: Day;
  cents: number;
  patient: ReceiptPerson;
  payer: ReceiptPerson;
  description: string;
}

export type LeftReason = 'REVERSED' | 'NO_PROFESSIONAL' | 'NO_CPF' | 'PAYER_NO_CPF' | 'COMPANY' | 'WALLET_IN' | 'WALLET_OUT';

export const LEFT_REASON_LABEL: Record<LeftReason, string> = {
  REVERSED: 'Recebimento estornado',
  NO_PROFESSIONAL: 'Sem profissional na conta',
  NO_CPF: 'Paciente sem CPF válido no cadastro',
  PAYER_NO_CPF: 'Responsável financeiro sem CPF no cadastro',
  COMPANY: 'Pago por convênio ou empresa, não por pessoa física',
  WALLET_IN: 'Adiantamento guardado na carteira do paciente: emita o recibo no aplicativo da Receita',
  WALLET_OUT: 'Pago com o saldo da carteira: o dinheiro entrou em outra data',
};

export interface LeftOut {
  id: string;
  code: number;
  paidOn: Day;
  cents: number;
  name: string;
  patientId: string | null;
  reason: LeftReason;
}

const cpfOk = (p: ReceiptPerson | null) => Boolean(p?.cpf && isValidCPF(p.cpf));

function reasonOut(r: ReceiptInput): LeftReason | null {
  if (r.reversed) return 'REVERSED';
  if (r.wallet === 'IN') return 'WALLET_IN';
  if (r.wallet === 'OUT') return 'WALLET_OUT';
  if (r.insurance || r.company || !r.patient) return 'COMPANY';
  if (!r.professionalId) return 'NO_PROFESSIONAL';
  if (!cpfOk(r.patient)) return 'NO_CPF';
  if (r.payer && !cpfOk(r.payer)) return 'PAYER_NO_CPF';
  return null;
}

/**
 * Separa o que vai no arquivo do que fica de fora, com o motivo. Recebimento de
 * outro profissional não aparece; o que está sem profissional aparece na lista
 * de fora, porque pode ser deste.
 */
export function splitReceipts(inputs: readonly ReceiptInput[], professionalId: string, occupation: string | null): { lines: ReceiptLine[]; left: LeftOut[] } {
  const servico = HEALTH_OCCUPATIONS.find((o) => o.code === occupation)?.service ?? 'Servico de saude';
  const grupos = new Map<string, ReceiptLine>();
  const left: LeftOut[] = [];
  for (const r of inputs) {
    if (r.professionalId && r.professionalId !== professionalId) continue;
    const motivo = reasonOut(r);
    if (motivo) {
      left.push({ id: r.id, code: r.code, paidOn: r.paidOn, cents: r.cents, name: r.patient?.name ?? r.company ?? '', patientId: r.patient?.id ?? null, reason: motivo });
      continue;
    }
    const patient = r.patient!;
    const payer = r.payer ?? patient;
    const chave = `${r.groupId ?? r.id}|${patient.id}|${r.paidOn}`;
    const ja = grupos.get(chave);
    if (ja) {
      ja.cents += r.cents;
      ja.ids.push(r.id);
      continue;
    }
    grupos.set(chave, {
      ids: [r.id],
      paidOn: r.paidOn,
      cents: r.cents,
      patient: { name: patient.name, cpf: onlyDigits(patient.cpf!) },
      payer: { name: payer.name, cpf: onlyDigits(payer.cpf!) },
      description: r.visitOn ? `${servico} em ${dayBR(r.visitOn)}` : servico,
    });
  }
  const lines = [...grupos.values()].filter((l) => l.cents > 0).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.patient.name.localeCompare(b.patient.name, 'pt-BR'));
  return { lines, left };
}

/** Texto do arquivo: sem acento, sem ponto e vírgula, aspas ou quebra de linha. */
export function plainText(s: string, max: number): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]|[;"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** 1234567 centavos vira "12345,67": vírgula no decimal e sem separador de milhar. */
export const fileAmount = (cents: number): string => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

export interface HealthProfessional {
  cpf: string;
  occupation: string;
  registry: string | null;
}

export function fileLine(l: ReceiptLine, p: HealthProfessional): string {
  return [
    dayBR(l.paidOn),
    'R01.001.001',
    p.occupation,
    fileAmount(l.cents),
    '', // valor da dedução
    plainText(l.description, 255),
    'PF',
    l.payer.cpf,
    l.patient.cpf,
    '', // CPF não informado
    '', // CNPJ
    '', // indicador de IRRF
    '', // valor do IRRF
    'S',
    onlyDigits(p.cpf),
    plainText(p.registry ?? '', MAX_REGISTRY),
  ].join(';');
}

/** Um arquivo aceita até 1000 linhas; acima disso, sai em partes. */
export const filePartCount = (lines: number): number => Math.max(1, Math.ceil(lines / MAX_LINES));

export function healthReceiptFile(lines: readonly ReceiptLine[], p: HealthProfessional, part = 1): string {
  return lines
    .slice((part - 1) * MAX_LINES, part * MAX_LINES)
    .map((l) => `${fileLine(l, p)}\r\n`)
    .join('');
}

/** Último dia para emitir recibo de um ano: fim de fevereiro do ano seguinte (ADE Cofis nº 11/2025). */
export function lastIssueDay(year: number): Day {
  const d = new Date(Date.UTC(year + 1, 2, 0));
  return d.toISOString().slice(0, 10);
}

export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(v);

export function monthRange(month: string): { from: Day; to: Day } {
  const [a, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10) };
}
