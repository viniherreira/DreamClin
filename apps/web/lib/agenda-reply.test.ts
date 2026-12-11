import { describe, expect, it } from 'vitest';
import { isAgendaButton, resolveResponseStatus, shortAnswerStatus } from './agenda-reply';

describe('resposta ao aviso da agenda', () => {
  it('os botões do aviso valem sempre', () => {
    expect(resolveResponseStatus('confirm', 'Confirmar')).toBe('CONFIRMED');
    expect(resolveResponseStatus('reschedule', null)).toBe('RESCHEDULED');
    expect(resolveResponseStatus('cancel', 'Cancelar')).toBe('CANCELLED');
    expect(isAgendaButton('opt2')).toBe(false);
    expect(resolveResponseStatus('opt2', '1', { repliedToReminder: false })).toBeNull();
  });

  it('texto solto nunca muda a consulta', () => {
    for (const t of ['1', 'sim', 'confirmo', 'cancelar', 'quero reagendar']) {
      expect(resolveResponseStatus(undefined, t)).toBeNull();
    }
  });

  it.each([
    ['1', 'CONFIRMED'],
    [' Sim! ', 'CONFIRMED'],
    ['Confirmo.', 'CONFIRMED'],
    ['CONFIRMAR', 'CONFIRMED'],
    ['2', 'RESCHEDULED'],
    ['Reagendar', 'RESCHEDULED'],
  ])('respondendo o aviso, "%s" vira %s', (t, esperado) => {
    expect(resolveResponseStatus(undefined, t, { repliedToReminder: true })).toBe(esperado);
  });

  it.each([
    'não quero cancelar',
    'cancelar',
    'cancela',
    '3',
    'confirmo amanhã se der',
    '1 dúvida',
    'sim, mas posso remarcar?',
    'pode reagendar pra mim depois?',
    '',
  ])('respondendo o aviso, "%s" não muda nada', (t) => {
    expect(resolveResponseStatus(undefined, t, { repliedToReminder: true })).toBeNull();
    expect(shortAnswerStatus(t)).toBeNull();
  });
});
