import type { ClinicView } from './platform-stats';

/**
 * Nota de saúde de uma clínica, de 0 a 100, para o painel do DreamClin.
 *
 * Soma quatro partes, e cada uma vem de um dado que o painel já lê:
 * - uso recente (35): quando a clínica mexeu no sistema pela última vez;
 * - volume (25): consultas marcadas nos últimos 30 dias (leads, para quem só tem o CRM);
 * - implantação (20): profissional cadastrado (ou equipe, no CRM) e WhatsApp conectado;
 * - cobrança (20): pagante ou cortesia valem tudo; teste, parte; fatura em aberto, pouco.
 *
 * Cancelada e sem plano ficam fora: não há o que acompanhar.
 */

export type Saude = 'saudavel' | 'atencao' | 'risco' | 'fora';

export const SAUDE_LABEL: Record<Saude, string> = {
  saudavel: 'Saudável',
  atencao: 'Atenção',
  risco: 'Em risco',
  fora: 'Fora da base',
};

export const SAUDES: readonly Saude[] = ['saudavel', 'atencao', 'risco', 'fora'];

export interface Health {
  score: number | null;
  saude: Saude;
  /** O que mais puxa a nota para baixo, do mais grave ao menos. */
  motivos: string[];
}

const DAY_MS = 86_400_000;

/** O que a nota lê de uma clínica: a lista e a ficha montam isso cada uma do seu jeito. */
export type HealthInput = Pick<
  ClinicView,
  'situacao' | 'lastActivityAt' | 'product' | 'leads' | 'appointments30d' | 'activeUsers' | 'professionals' | 'whatsappConnected'
>;

export function healthOf(c: HealthInput, now: Date): Health {
  if (c.situacao === 'cancelada' || c.situacao === 'sem_plano') return { score: null, saude: 'fora', motivos: [] };

  const faltas: { peso: number; texto: string }[] = [];

  // Uso recente.
  const dias = c.lastActivityAt ? Math.floor((now.getTime() - c.lastActivityAt.getTime()) / DAY_MS) : null;
  let uso = 0;
  if (dias !== null && dias <= 3) uso = 35;
  else if (dias !== null && dias <= 7) uso = 25;
  else if (dias !== null && dias <= 14) uso = 12;
  if (uso < 25) faltas.push({ peso: 35 - uso, texto: dias === null ? 'Nunca usou o sistema' : `Sem uso há ${dias} dias` });

  // Volume.
  const soCrm = c.product === 'CRM';
  let volume = 0;
  if (soCrm) {
    if (c.leads >= 50) volume = 25;
    else if (c.leads >= 10) volume = 15;
    else if (c.leads >= 1) volume = 8;
    if (volume < 15) faltas.push({ peso: 25 - volume, texto: c.leads ? `Só ${c.leads} leads no CRM` : 'Nenhum lead no CRM' });
  } else {
    const n = c.appointments30d;
    if (n >= 40) volume = 25;
    else if (n >= 15) volume = 18;
    else if (n >= 5) volume = 10;
    else if (n >= 1) volume = 5;
    if (volume < 18) faltas.push({ peso: 25 - volume, texto: n ? `Só ${n} consultas em 30 dias` : 'Nenhuma consulta em 30 dias' });
  }

  // Implantação.
  let implantacao = 0;
  const equipe = soCrm ? c.activeUsers > 1 : c.professionals > 0;
  if (equipe) implantacao += 10;
  else faltas.push({ peso: 10, texto: soCrm ? 'Só uma pessoa usando' : 'Nenhum profissional cadastrado' });
  if (c.whatsappConnected) implantacao += 10;
  else faltas.push({ peso: 10, texto: 'WhatsApp não conectado' });

  // Cobrança.
  let cobranca = 0;
  if (c.situacao === 'pagante' || c.situacao === 'cortesia') cobranca = 20;
  else if (c.situacao === 'teste') cobranca = 12;
  else if (c.situacao === 'em_aberto') cobranca = 5;
  if (c.situacao === 'em_aberto') faltas.push({ peso: 15, texto: 'Fatura em aberto' });
  else if (c.situacao === 'teste_encerrado') faltas.push({ peso: 20, texto: 'Teste acabou sem assinatura' });
  else if (c.situacao === 'suspensa') faltas.push({ peso: 20, texto: 'Acesso suspenso por falta de pagamento' });

  const score = uso + volume + implantacao + cobranca;
  const saude: Saude = score >= 70 ? 'saudavel' : score >= 40 ? 'atencao' : 'risco';
  const motivos = faltas.sort((a, b) => b.peso - a.peso).map((f) => f.texto);
  return { score, saude, motivos };
}
