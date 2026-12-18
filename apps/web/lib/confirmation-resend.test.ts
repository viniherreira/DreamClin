import { describe, expect, it } from 'vitest';
import { daytime, dueResend, readResendRules, resendRulesProblem, resendRuleText, wallToInstant, type ResendRule } from './confirmation-resend';

const REGRAS: ResendRule[] = [
  { when: 'AFTER', hours: 24 },
  { when: 'BEFORE', hours: 3 },
];
/** Consulta na sexta, 18/12/2026, às 15h no relógio da clínica (18h em UTC). */
const consulta = new Date('2026-12-18T15:00:00Z');
/** O lembrete saiu na quarta às 10h (13h em UTC). */
const pediu = new Date('2026-12-16T13:00:00Z');
const estado = (extra: Partial<Parameters<typeof dueResend>[1]> = {}) => ({ startTime: consulta, askedAt: pediu, lastSentAt: pediu, done: [] as number[], ...extra });

describe('regras do reenvio', () => {
  it('lê o que veio do banco e deixa de fora o que não presta', () => {
    expect(readResendRules(null)).toEqual([]);
    expect(readResendRules('x')).toEqual([]);
    expect(readResendRules([...REGRAS, { when: 'AFTER', hours: 24 }, { when: 'OUTRA', hours: 5 }, { when: 'BEFORE', hours: 2.5 }, { when: 'AFTER', hours: 1 }, null])).toEqual(REGRAS);
  });

  it('nunca passa de três', () => {
    const quatro = [5, 6, 7, 8].map((hours) => ({ when: 'BEFORE', hours }));
    expect(readResendRules(quatro)).toHaveLength(3);
    expect(resendRulesProblem(quatro as ResendRule[])).toMatch(/no máximo 3/);
  });

  it('explica o que está errado na tela', () => {
    expect(resendRulesProblem([])).toBeNull();
    expect(resendRulesProblem(REGRAS)).toBeNull();
    expect(resendRulesProblem([{ when: 'AFTER', hours: 1 }])).toMatch(/de 2 a 168/);
    expect(resendRulesProblem([{ when: 'BEFORE', hours: 73 }])).toMatch(/de 1 a 72/);
    expect(resendRulesProblem([REGRAS[0], REGRAS[0]])).toMatch(/mesma hora/);
    expect(resendRulesProblem([{ when: 'X' as 'AFTER', hours: 3 }])).toMatch(/Escolha/);
  });

  it('escreve por extenso', () => {
    expect(REGRAS.map(resendRuleText)).toEqual(['24 horas depois da mensagem', '3 horas antes da consulta']);
    expect(resendRuleText({ when: 'BEFORE', hours: 1 })).toBe('1 hora antes da consulta');
  });
});

describe('hora do envio', () => {
  it('hora de parede vira o momento real', () => {
    expect(wallToInstant(consulta).toISOString()).toBe('2026-12-18T18:00:00.000Z');
  });

  it('das 20h às 8h espera as 8h', () => {
    expect(daytime(new Date('2026-12-16T23:30:00Z')).toISOString()).toBe('2026-12-17T11:00:00.000Z');
    expect(daytime(new Date('2026-12-17T05:00:00Z')).toISOString()).toBe('2026-12-17T11:00:00.000Z');
    const dia = new Date('2026-12-17T15:00:00Z');
    expect(daytime(dia)).toEqual(dia);
  });
});

describe('qual reenvio vence agora', () => {
  it('o primeiro sai 24 horas depois do pedido, e só uma vez', () => {
    expect(dueResend(REGRAS, estado(), new Date('2026-12-17T12:59:00Z'))).toBeNull();
    expect(dueResend(REGRAS, estado(), new Date('2026-12-17T13:00:00Z'))).toBe(0);
    expect(dueResend(REGRAS, estado({ done: [0] }), new Date('2026-12-17T13:01:00Z'))).toBeNull();
  });

  it('o segundo sai 3 horas antes da consulta', () => {
    expect(dueResend(REGRAS, estado({ done: [0], lastSentAt: new Date('2026-12-17T13:00:00Z') }), new Date('2026-12-18T15:00:00Z'))).toBe(1);
  });

  it('passou muito da hora, não sai: ligar a função não dispara uma rajada', () => {
    expect(dueResend(REGRAS, estado(), new Date('2026-12-17T15:00:00Z'))).toBeNull();
  });

  it('não manda colado em outra mensagem da mesma consulta', () => {
    expect(dueResend(REGRAS, estado({ lastSentAt: new Date('2026-12-17T12:00:00Z') }), new Date('2026-12-17T13:30:00Z'))).toBeNull();
  });

  it('a mensagem saiu depois da hora do reenvio: ela já fez esse papel', () => {
    const tarde = new Date('2026-12-18T15:30:00Z');
    expect(dueResend([{ when: 'BEFORE', hours: 3 }], estado({ askedAt: tarde, lastSentAt: new Date('2026-12-18T13:00:00Z') }), new Date('2026-12-18T15:45:00Z'))).toBeNull();
  });

  it('em cima da hora da consulta, não pede mais', () => {
    expect(dueResend([{ when: 'BEFORE', hours: 1 }], estado(), new Date('2026-12-18T17:45:00Z'))).toBeNull();
    expect(dueResend([{ when: 'BEFORE', hours: 1 }], estado(), new Date('2026-12-18T17:10:00Z'))).toBe(0);
  });

  it('o que vence à noite sai de manhã', () => {
    // Consulta às 9h: 3 horas antes são 6h da manhã. Sai às 8h.
    const cedo = estado({ startTime: new Date('2026-12-18T09:00:00Z') });
    expect(dueResend([{ when: 'BEFORE', hours: 3 }], cedo, new Date('2026-12-18T09:30:00Z'))).toBeNull();
    expect(dueResend([{ when: 'BEFORE', hours: 3 }], cedo, new Date('2026-12-18T11:00:00Z'))).toBe(0);
  });
});
