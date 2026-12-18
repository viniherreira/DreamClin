import { subscribed, type ClinicView } from './platform-stats';

/**
 * A receita do DreamClin mês a mês, montada sem banco a partir das contagens
 * que `loadRevenue` traz já agrupadas por mês (fuso de Brasília).
 *
 * "Recebido" é dinheiro que entrou: como o plano é pago por período (3, 6 ou
 * 12 meses de uma vez), um mês com muitas renovações sobe sem que a receita
 * recorrente tenha mudado. A receita recorrente é a de `summarize`.
 */

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const DAY_MS = 86_400_000;

export interface Mes {
  /** aaaa-mm */
  month: string;
  label: string;
}

/** Os últimos `n` meses em Brasília, do mais antigo ao atual. */
export function ultimosMeses(n: number, now: Date): Mes[] {
  const br = new Date(now.getTime() - 3 * 3_600_000);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - (n - 1) + i, 1));
    return {
      month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: `${MESES[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`,
    };
  });
}

/** Dia 1 do mais antigo dos `n` meses, como instante (00:00 em Brasília). */
export function inicioDosMeses(n: number, now: Date): Date {
  const br = new Date(now.getTime() - 3 * 3_600_000);
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - (n - 1), 1, 3));
}

export interface RevenueRaw {
  recebido: { mes: string; cents: number; n: number }[];
  /** Mês da primeira fatura paga de cada clínica. */
  novas: { mes: string; n: number }[];
  canceladas: { mes: string; n: number }[];
  /** Cancelamentos nos últimos 30 dias. */
  canceladas30d: number;
}

export interface RevenueMonth extends Mes {
  recebidoCents: number;
  faturas: number;
  novas: number;
  canceladas: number;
  /** Clínicas criadas no mês. */
  criadas: number;
  /** Dessas, quantas já assinaram. */
  convertidas: number;
}

export interface RevenueReport {
  meses: RevenueMonth[];
  recebidoTotalCents: number;
  novasTotal: number;
  canceladasTotal: number;
  /** Cancelamentos em 30 dias sobre quem pagava ou cancelou nesse tempo. Null sem base. */
  taxaCancelamento30d: number | null;
}

export function buildRevenue(raw: RevenueRaw, clinics: readonly ClinicView[], pagantes: number, n: number, now: Date): RevenueReport {
  const porMes = new Map(
    ultimosMeses(n, now).map((m) => [m.month, { ...m, recebidoCents: 0, faturas: 0, novas: 0, canceladas: 0, criadas: 0, convertidas: 0 }]),
  );
  for (const r of raw.recebido) {
    const m = porMes.get(r.mes);
    if (m) {
      m.recebidoCents += r.cents;
      m.faturas += r.n;
    }
  }
  for (const r of raw.novas) {
    const m = porMes.get(r.mes);
    if (m) m.novas += r.n;
  }
  for (const r of raw.canceladas) {
    const m = porMes.get(r.mes);
    if (m) m.canceladas += r.n;
  }
  for (const c of clinics) {
    const br = new Date(c.createdAt.getTime() - 3 * 3_600_000);
    const m = porMes.get(`${br.getUTCFullYear()}-${String(br.getUTCMonth() + 1).padStart(2, '0')}`);
    if (!m) continue;
    m.criadas++;
    if (subscribed(c)) m.convertidas++;
  }
  const meses = [...porMes.values()];
  const base = pagantes + raw.canceladas30d;
  return {
    meses,
    recebidoTotalCents: meses.reduce((t, m) => t + m.recebidoCents, 0),
    novasTotal: meses.reduce((t, m) => t + m.novas, 0),
    canceladasTotal: meses.reduce((t, m) => t + m.canceladas, 0),
    taxaCancelamento30d: base ? raw.canceladas30d / base : null,
  };
}

export const desde30 = (now: Date) => new Date(now.getTime() - 30 * DAY_MS);
