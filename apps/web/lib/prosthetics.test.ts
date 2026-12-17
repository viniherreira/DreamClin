import { describe, expect, it } from 'vitest';
import { daysLate, effectiveStage, labReport, labTrips, moveProblem, orderTeeth, suggestWork, workName, type StageEntry } from './prosthetics';

const e = (stage: StageEntry['stage'], onDay: string, dueOn: string | null = null): StageEntry => ({ stage, onDay, dueOn });

describe('prótese: etapas', () => {
  it('o agendamento da instalação muda a etapa que aparece', () => {
    const em = (status: string) => effectiveStage('INSTALL_SCHEDULED', { status, day: '2026-12-20' });
    expect(em('SCHEDULED')).toBe('INSTALL_SCHEDULED');
    expect(em('CONFIRMED')).toBe('INSTALL_SCHEDULED');
    expect(em('RESCHEDULED')).toBe('INSTALL_SCHEDULED');
    expect(em('ATTENDED')).toBe('INSTALLED');
    expect(em('CANCELLED')).toBe('RETURNED');
    expect(em('MISSED')).toBe('RETURNED');
    // Agendamento apagado: o trabalho continua na clínica.
    expect(effectiveStage('INSTALL_SCHEDULED', null)).toBe('RETURNED');
    // Fora dessa etapa, o agendamento não manda em nada.
    expect(effectiveStage('AT_LAB', { status: 'ATTENDED', day: '2026-12-20' })).toBe('AT_LAB');
  });

  it('só atrasa enquanto está no laboratório, e no dia do prazo ainda não', () => {
    expect(daysLate('AT_LAB', '2026-12-10', '2026-12-13')).toBe(3);
    expect(daysLate('AT_LAB', '2026-12-13', '2026-12-13')).toBe(0);
    expect(daysLate('RETURNED', '2026-12-10', '2026-12-13')).toBe(0);
    expect(daysLate('AT_LAB', null, '2026-12-13')).toBe(0);
  });

  it('cada ida ao laboratório tem o envio, o prazo e a volta dela', () => {
    expect(labTrips([e('TO_SEND', '2026-12-01'), e('AT_LAB', '2026-12-02', '2026-12-08'), e('TRY_IN', '2026-12-07'), e('AT_LAB', '2026-12-08', '2026-12-15')])).toEqual([
      { sent: '2026-12-02', due: '2026-12-08', back: '2026-12-07' },
      { sent: '2026-12-08', due: '2026-12-15', back: null },
    ]);
  });

  it('recusa envio sem laboratório ou prazo, data no futuro e data antes da última mudança', () => {
    const ok = { hasLab: true, dueOn: '2026-12-20', onDay: '2026-12-10', today: '2026-12-10', lastDay: '2026-12-09' };
    expect(moveProblem('TO_SEND', 'AT_LAB', ok)).toBeNull();
    expect(moveProblem('TRY_IN', 'AT_LAB', ok)).toBeNull();
    expect(moveProblem('TO_SEND', 'AT_LAB', { ...ok, hasLab: false })).toMatch(/laboratório/);
    expect(moveProblem('TO_SEND', 'AT_LAB', { ...ok, dueOn: null })).toMatch(/prazo/);
    expect(moveProblem('TO_SEND', 'AT_LAB', { ...ok, dueOn: '2026-12-09' })).toMatch(/prazo/);
    expect(moveProblem('AT_LAB', 'RETURNED', { ...ok, onDay: '2026-12-11' })).toMatch(/futuro/);
    expect(moveProblem('AT_LAB', 'RETURNED', { ...ok, onDay: '2026-12-08' })).toMatch(/última mudança/);
    expect(moveProblem('RETURNED', 'INSTALL_SCHEDULED', ok)).toMatch(/agenda/);
    expect(moveProblem('AT_LAB', 'AT_LAB', ok)).toMatch(/já está/);
  });
});

describe('prótese: nomes', () => {
  it('sugere o trabalho pelo nome do procedimento ou da marcação', () => {
    expect(suggestWork('Coroa de zircônia')).toBe('COROA');
    expect(suggestWork('Coroa provisória')).toBe('PROVISORIO');
    expect(suggestWork('Prótese / ponte')).toBe('PONTE');
    expect(suggestWork('Lentes de contato dental')).toBe('FACETA');
    expect(suggestWork('Prótese total superior')).toBe('TOTAL');
    expect(suggestWork('Placa miorrelaxante')).toBe('PLACA');
    expect(suggestWork('Onlay em porcelana')).toBe('OUTRO');
    expect(suggestWork('Limpeza')).toBeNull();
    expect(suggestWork('Restauração em resina')).toBeNull();
  });
  it('escreve o trabalho e os dentes', () => {
    expect(workName('OUTRO', 'Onlay')).toBe('Onlay');
    expect(workName('TOTAL')).toBe('Prótese total');
    expect(orderTeeth([21, 11])).toBe('Dentes 11 e 21');
    expect(orderTeeth([75])).toBe('Dentes 75');
    expect(orderTeeth([])).toBe('');
  });
});

describe('prótese: relatório por laboratório', () => {
  const pedido = (labId: string, history: StageEntry[], costCents: number | null = 10_000) => ({ labId, labName: `Lab ${labId}`, costCents, history });

  it('conta pelo primeiro envio, com média até a volta definitiva, atraso e prova repetida', () => {
    const r = labReport(
      [
        // Duas provas: foi dia 1, voltou de vez dia 21 (20 dias) e atrasou na segunda ida.
        pedido('1', [e('TO_SEND', '2026-11-30'), e('AT_LAB', '2026-12-01', '2026-12-08'), e('TRY_IN', '2026-12-07'), e('AT_LAB', '2026-12-08', '2026-12-12'), e('TRY_IN', '2026-12-14'), e('AT_LAB', '2026-12-15', '2026-12-22'), e('RETURNED', '2026-12-21'), e('INSTALLED', '2026-12-28')]),
        // Direto: 10 dias, no prazo.
        pedido('1', [e('AT_LAB', '2026-12-02', '2026-12-12'), e('RETURNED', '2026-12-12')]),
        // Voltou, mas foi reenviado: ainda não tem volta definitiva e não entra na média.
        pedido('1', [e('AT_LAB', '2026-12-03', '2026-12-10'), e('RETURNED', '2026-12-09'), e('AT_LAB', '2026-12-10', '2027-01-10')], null),
        pedido('2', [e('AT_LAB', '2026-12-05', '2026-12-20')]),
        // Fora do período e nunca enviado.
        pedido('2', [e('AT_LAB', '2026-11-05', '2026-11-20')]),
        pedido('2', [e('TO_SEND', '2026-12-05')]),
      ],
      '2026-12-01',
      '2026-12-31',
      '2026-12-29',
    );
    expect(r).toEqual([
      { labId: '1', lab: 'Lab 1', count: 3, avgDays: 15, late: 1, extraTryIns: 1, costCents: 20_000 },
      { labId: '2', lab: 'Lab 2', count: 1, avgDays: null, late: 1, extraTryIns: 0, costCents: 10_000 },
    ]);
  });
});
