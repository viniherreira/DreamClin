import { describe, expect, it } from 'vitest';
import { readRepeat, readReviewDays, repeatReason, reviewIsDue, reviewReason, splitRepeat } from './procedure-returns';

describe('retornos por procedimento', () => {
  it('escreve o motivo com o artigo certo', () => {
    expect(reviewReason('Toxina botulínica')).toBe('Revisão da toxina botulínica');
    expect(reviewReason('Peeling químico')).toBe('Revisão do peeling químico');
    expect(reviewReason('Fios de PDO')).toBe('Revisão dos fios de PDO');
    expect(repeatReason('Preenchimento labial')).toBe('Hora de reaplicar o preenchimento labial');
    expect(repeatReason('Limpeza de pele')).toBe('Hora de repetir a limpeza de pele');
    expect(repeatReason('Manutenção ortodôntica')).toBe('Hora de repetir a manutenção ortodôntica');
    expect(reviewReason('PRP capilar')).toBe('Revisão do PRP capilar');
  });

  it('15 dias depois da toxina a revisão aparece, e some se a pessoa já voltou', () => {
    expect(reviewIsDue('2026-12-01', 15, '2026-12-01', '2026-12-16')).toBe(true);
    expect(reviewIsDue('2026-12-01', 15, '2026-12-01', '2026-12-13')).toBe(true);
    expect(reviewIsDue('2026-12-01', 15, '2026-12-01', '2026-12-12')).toBe(false);
    expect(reviewIsDue('2026-12-01', 15, '2026-12-14', '2026-12-16')).toBe(false);
    expect(reviewIsDue('2026-06-01', 15, '2026-06-01', '2026-12-16')).toBe(false);
  });

  it('lê meses ou dias e devolve como foi escrito', () => {
    expect(readRepeat('6', 'MONTHS')).toBe(180);
    expect(readRepeat('45', 'DAYS')).toBe(45);
    expect(readRepeat('', 'MONTHS')).toBeNull();
    expect(readRepeat('-1', 'MONTHS')).toBeUndefined();
    expect(readRepeat('999', 'MONTHS')).toBeUndefined();
    expect(readReviewDays('abc')).toBeUndefined();
    expect(readReviewDays(null)).toBeNull();
    expect(splitRepeat(180)).toEqual({ value: '6', unit: 'MONTHS' });
    expect(splitRepeat(45)).toEqual({ value: '45', unit: 'DAYS' });
  });
});
