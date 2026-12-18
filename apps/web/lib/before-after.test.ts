import { describe, expect, it } from 'vitest';
import { ANGLE_KEYS, angleKey, comparableGroups, consentDocument, consentState, pairProblem, type Angle } from './before-after';
import { sanitizeDocHtml } from './doc-template';

const foto = (id: string, angle: Angle, takenOn: string, angleLabel: string | null = null) => ({ id, fileId: `f${id}`, angle, angleLabel, takenOn, procedureId: null, patientId: 'p1' });

describe('antes e depois', () => {
  it('agrupa por ângulo e só compara onde há duas fotos', () => {
    const g = comparableGroups([foto('3', 'LIVRE', '2026-03-01', 'Abdômen'), foto('2', 'FRENTE', '2026-02-01'), foto('1', 'FRENTE', '2026-01-01'), foto('4', 'LIVRE', '2026-01-01', 'abdômen'), foto('5', 'PERFIL_DIR', '2026-01-01')]);
    expect(g.map((x) => x.name.toLowerCase())).toEqual(['frente', 'abdômen']);
    expect(g[0].photos.map((p) => p.id)).toEqual(['1', '2']);
  });

  it('recusa ângulos diferentes, a mesma foto, ordem trocada e pacientes diferentes', () => {
    const a = foto('1', 'FRENTE', '2026-01-01');
    const b = foto('2', 'FRENTE', '2026-02-01');
    expect(pairProblem(a, b)).toBeNull();
    expect(pairProblem(a, a)).toContain('diferentes');
    expect(pairProblem(b, a)).toContain('mais nova');
    expect(pairProblem(a, foto('3', 'DIR_45', '2026-02-01'))).toContain('mesmo ângulo');
    expect(pairProblem(a, { ...b, patientId: 'p2' })).toContain('pacientes');
    expect(new Set(ANGLE_KEYS.map((k) => angleKey(k, null))).size).toBe(ANGLE_KEYS.length);
  });

  it('a autorização vale só assinada e não retirada', () => {
    const agora = new Date('2026-12-16T12:00:00Z');
    const s = (status: string, dias = 5) => ({ status, expiresAt: new Date(agora.getTime() + dias * 86_400_000) });
    expect(consentState(null, agora)).toBe('NONE');
    expect(consentState({ revokedAt: null, signatures: [s('PENDING')] }, agora)).toBe('WAITING');
    expect(consentState({ revokedAt: null, signatures: [s('VIEWED', -1)] }, agora)).toBe('EXPIRED');
    expect(consentState({ revokedAt: null, signatures: [s('REFUSED')] }, agora)).toBe('REFUSED');
    expect(consentState({ revokedAt: null, signatures: [s('PENDING'), s('SIGNED', -30)] }, agora)).toBe('SIGNED');
    expect(consentState({ revokedAt: agora, signatures: [s('SIGNED')] }, agora)).toBe('REVOKED');
  });

  it('o texto da autorização é o que o documento aceita, e o nome não vira HTML', () => {
    for (const kind of ['CLINICAL', 'DISCLOSURE'] as const) {
      const d = consentDocument(kind, { patient: '<img src=x>Ana & Cia', clinic: 'Clínica' });
      expect(d.body).not.toContain('<img');
      expect(sanitizeDocHtml(d.body)).toBe(d.body);
    }
  });
});
