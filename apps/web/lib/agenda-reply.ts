import type { AppointmentStatus } from '@clinicaiq/db';

/**
 * Como a resposta do paciente a um aviso da agenda vira a situação da consulta.
 * Puro, testado por tabela.
 *
 * Só muda a consulta: o botão do aviso, ou uma resposta curta e exata ("1",
 * "sim", "confirmo") dada com o "responder" em cima do próprio aviso. Texto
 * solto nunca muda nada ("não quero cancelar" não cancela), e texto nunca
 * cancela: cancelar só pelo botão Cancelar.
 */

const BUTTON_TO_STATUS: Record<string, AppointmentStatus> = {
  confirm: 'CONFIRMED',
  reschedule: 'RESCHEDULED',
  cancel: 'CANCELLED',
};

/** O id é um dos botões dos avisos da agenda? */
export const isAgendaButton = (buttonId?: string | null): boolean => !!buttonId && buttonId in BUTTON_TO_STATUS;

const CONFIRMA = new Set(['1', 'sim', 'confirmo', 'confirmar', 'confirmado', 'confirmada']);
const REAGENDA = new Set(['2', 'reagendar', 'remarcar']);

/** Resposta curta e exata, sem acento, caixa e pontuação no fim. Nunca cancela. */
export function shortAnswerStatus(text?: string | null): AppointmentStatus | null {
  const t = (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[.!\s]+$/, '');
  if (CONFIRMA.has(t)) return 'CONFIRMED';
  if (REAGENDA.has(t)) return 'RESCHEDULED';
  return null;
}

/**
 * A situação que a resposta pede, ou null. `repliedToReminder`: a mensagem foi
 * dada em resposta ao aviso (o id do contexto bate com o aviso enviado).
 */
export function resolveResponseStatus(
  buttonReplyId?: string | null,
  text?: string | null,
  opts: { repliedToReminder?: boolean } = {},
): AppointmentStatus | null {
  if (isAgendaButton(buttonReplyId)) return BUTTON_TO_STATUS[buttonReplyId!];
  if (!opts.repliedToReminder) return null;
  return shortAnswerStatus(text);
}
