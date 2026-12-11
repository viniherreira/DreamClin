import { describe, expect, it } from 'vitest';
import { statusAdvances, statusesBefore } from './message-status';

describe('status da mensagem só para frente', () => {
  it('lida não volta para entregue', () => {
    expect(statusAdvances('READ', 'DELIVERED')).toBe(false);
    expect(statusAdvances('SENT', 'READ')).toBe(true);
  });
  it('falha só antes de entregar', () => {
    expect(statusAdvances('DELIVERED', 'FAILED')).toBe(false);
    expect(statusAdvances('SENT', 'FAILED')).toBe(true);
  });
  it('de onde cada status pode vir', () => {
    expect(statusesBefore('DELIVERED')).toEqual(['PENDING', 'SENT', 'FAILED']);
    expect(statusesBefore('READ')).toEqual(['PENDING', 'SENT', 'DELIVERED', 'FAILED']);
    expect(statusesBefore('FAILED')).toEqual(['PENDING', 'SENT', 'FAILED']);
  });
});
