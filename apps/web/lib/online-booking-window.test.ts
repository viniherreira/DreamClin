import { describe, expect, it } from 'vitest';
import { notBeforeMinutes } from './online-booking-window';

describe('antecedência mínima do agendamento online', () => {
  const agora = { date: '2027-03-01', minutes: 15 * 60 };

  it('hoje e amanhã, como antes', () => {
    expect(notBeforeMinutes(agora, '2027-03-01', 2)).toBe(17 * 60);
    expect(notBeforeMinutes(agora, '2027-03-02', 2)).toBe(0);
    expect(notBeforeMinutes(agora, '2027-03-02', 24)).toBe(15 * 60);
  });

  it('acima de 24 horas fecha também os dias seguintes', () => {
    expect(notBeforeMinutes(agora, '2027-03-02', 48)).toBe(39 * 60);
    expect(notBeforeMinutes(agora, '2027-03-03', 48)).toBe(15 * 60);
    expect(notBeforeMinutes(agora, '2027-03-04', 48)).toBe(0);
    expect(notBeforeMinutes(agora, '2027-03-05', 72)).toBe(0);
    expect(notBeforeMinutes(agora, '2027-03-04', 72)).toBe(15 * 60);
  });

  it('sem antecedência, só o que ainda não passou', () => {
    expect(notBeforeMinutes(agora, '2027-03-01', 0)).toBe(15 * 60);
    expect(notBeforeMinutes(agora, '2027-03-10', 0)).toBe(0);
  });
});
