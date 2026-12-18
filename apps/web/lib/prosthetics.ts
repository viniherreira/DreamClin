import { daysBetween, type Day } from './financeiro/dates';
import { teethLabel } from './teeth';

/**
 * Prótese com o laboratório (spec 2026-12-15, F4). Regras puras: etapas, prazo,
 * idas ao laboratório e o relatório. O banco fica em `prosthetics-server.ts`.
 *
 * A etapa guardada é a última que alguém escolheu. "Instalação agendada" depende
 * do agendamento: atendido vira "Instalado" e cancelado ou falta devolve o
 * trabalho para "Voltou para a clínica", sem ninguém precisar mexer no quadro.
 */
export const STAGES = ['TO_SEND', 'AT_LAB', 'TRY_IN', 'RETURNED', 'INSTALL_SCHEDULED', 'INSTALLED'] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s);

export const STAGE_LABEL: Record<Stage, string> = {
  TO_SEND: 'A enviar',
  AT_LAB: 'No laboratório',
  TRY_IN: 'Prova no paciente',
  RETURNED: 'Voltou para a clínica',
  INSTALL_SCHEDULED: 'Instalação agendada',
  INSTALLED: 'Instalado',
};

export const WORK_TYPES = {
  COROA: 'Coroa',
  PONTE: 'Ponte',
  PROTOCOLO: 'Protocolo',
  TOTAL: 'Prótese total',
  PARCIAL: 'Parcial removível',
  PROVISORIO: 'Provisório',
  PINO: 'Pino',
  FACETA: 'Faceta',
  PLACA: 'Placa',
  OUTRO: 'Outro',
} as const;
export type WorkType = keyof typeof WORK_TYPES;
export const isWorkType = (w: string): w is WorkType => Object.hasOwn(WORK_TYPES, w);
export const workName = (type: string, label?: string | null) => (type === 'OUTRO' && label ? label : isWorkType(type) ? WORK_TYPES[type] : type);

/** Os dentes do pedido por extenso. Dente de leite não entra no `teethLabel`, que é do orçamento. */
export const orderTeeth = (teeth: readonly number[]) => (teeth.some((t) => t >= 50) ? `Dentes ${[...teeth].sort((a, b) => a - b).join(', ')}` : teethLabel([...teeth]));

export const lateText = (days: number) => `${days} ${days === 1 ? 'dia' : 'dias'} de atraso`;

/** Sugestão de trabalho a partir da marcação do odontograma ou do nome do procedimento. */
export function suggestWork(text: string): WorkType | null {
  const t = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/provisori/.test(t)) return 'PROVISORIO';
  if (/protocolo/.test(t)) return 'PROTOCOLO';
  if (/protese total|dentadura/.test(t)) return 'TOTAL';
  if (/parcial|removivel|\bppr\b/.test(t)) return 'PARCIAL';
  if (/ponte|\bbridge\b/.test(t)) return 'PONTE';
  if (/faceta|\bveneer\b|lentes? de contato|\blentes?\b/.test(t)) return 'FACETA';
  if (/\bpino\b|nucleo/.test(t)) return 'PINO';
  if (/\bplaca\b/.test(t)) return 'PLACA';
  if (/coroa|\bcrown\b/.test(t)) return 'COROA';
  if (/protese|onlay|inlay|overlay|bloco ceramico|restauracao indireta/.test(t)) return 'OUTRO';
  return null;
}

export interface InstallAppointment {
  status: string;
  day: Day;
}

/** A etapa que a tela mostra, olhando também o agendamento da instalação. */
export function effectiveStage(stage: Stage, appt: InstallAppointment | null): Stage {
  if (stage !== 'INSTALL_SCHEDULED') return stage;
  if (!appt || appt.status === 'CANCELLED' || appt.status === 'MISSED') return 'RETURNED';
  return appt.status === 'ATTENDED' ? 'INSTALLED' : 'INSTALL_SCHEDULED';
}

/** Dias de atraso no laboratório. Só conta enquanto o trabalho está lá. */
export function daysLate(stage: Stage, dueOn: Day | null, today: Day): number {
  return stage === 'AT_LAB' && dueOn && dueOn < today ? daysBetween(dueOn, today) : 0;
}

export interface StageEntry {
  stage: Stage;
  onDay: Day;
  /** Prazo combinado daquela ida ao laboratório. */
  dueOn: Day | null;
}

/** Cada ida ao laboratório, na ordem. `back` nulo = ainda está lá. */
export function labTrips(history: readonly StageEntry[]): { sent: Day; due: Day | null; back: Day | null }[] {
  return history.flatMap((h, i) => (h.stage === 'AT_LAB' ? [{ sent: h.onDay, due: h.dueOn, back: history[i + 1]?.onDay ?? null }] : []));
}

/** O que impede a mudança, ou null. Corrigir um engano é permitido: o quadro aceita voltar etapas. */
export function moveProblem(from: Stage, to: Stage, o: { hasLab: boolean; dueOn: Day | null; onDay: Day; today: Day; lastDay: Day | null }): string | null {
  if (from === to) return 'O trabalho já está nesta etapa.';
  if (to === 'INSTALL_SCHEDULED') return 'Marque a instalação na agenda. O cartão muda sozinho.';
  if (o.onDay > o.today) return 'A data não pode ser no futuro.';
  if (o.lastDay && o.onDay < o.lastDay) return 'A data não pode ser antes da última mudança.';
  if (to === 'AT_LAB') {
    if (!o.hasLab) return 'Escolha o laboratório antes de enviar.';
    if (!o.dueOn) return 'Informe o prazo combinado com o laboratório.';
    if (o.dueOn < o.onDay) return 'O prazo não pode ser antes do envio.';
  }
  return null;
}

export interface ReportOrder {
  labId: string | null;
  labName: string;
  costCents: number | null;
  history: StageEntry[];
}
export interface LabRow {
  labId: string | null;
  lab: string;
  count: number;
  /** Média de dias entre o primeiro envio e a volta definitiva. Nulo = nada voltou ainda. */
  avgDays: number | null;
  late: number;
  extraTryIns: number;
  costCents: number;
}

/** Trabalhos enviados pela primeira vez no período, somados por laboratório. */
export function labReport(orders: readonly ReportOrder[], from: Day, to: Day, today: Day): LabRow[] {
  const por = new Map<string, LabRow & { days: number[] }>();
  for (const o of orders) {
    const idas = labTrips(o.history);
    const enviado = idas[0]?.sent;
    if (!enviado || enviado < from || enviado > to) continue;
    const chave = o.labId ?? '';
    const l = por.get(chave) ?? { labId: o.labId, lab: o.labName, count: 0, avgDays: null, late: 0, extraTryIns: 0, costCents: 0, days: [] };
    l.count += 1;
    l.costCents += o.costCents ?? 0;
    if (idas.some((i) => i.due && (i.back ?? today) > i.due)) l.late += 1;
    l.extraTryIns += Math.max(0, o.history.filter((h) => h.stage === 'TRY_IN').length - 1);
    // A volta que vale é a primeira depois da última ida; até lá, o trabalho não conta na média.
    const ultimaIda = o.history.map((h) => h.stage).lastIndexOf('AT_LAB');
    const volta = o.history.slice(ultimaIda + 1).find((h) => h.stage === 'RETURNED' || h.stage === 'INSTALLED');
    if (volta) l.days.push(daysBetween(enviado, volta.onDay));
    por.set(chave, l);
  }
  return [...por.values()]
    .map(({ days, ...l }) => ({ ...l, avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null }))
    .sort((a, b) => b.count - a.count || a.lab.localeCompare(b.lab, 'pt-BR'));
}
