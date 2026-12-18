import { describe, expect, it } from 'vitest';
import {
  councilsOf, formatRegistration, hasFeature, initialCatalog, otherSegmentMessage, parseRegistration,
  parseSegment, readCouncil, SEGMENT_TERMS, SEGMENTS, specialtiesOf, term,
} from './segment';

const DENTAL = /dente|dentist|dental|dentária|odonto|sorriso|canal|implante|clareament|cadeira|restaura|resina|coroa|prótese|\bCRO\b/i;

describe('tipo de clínica', () => {
  it('cada função é de um tipo só', () => {
    expect(hasFeature('ODONTOLOGIA', 'odontograma')).toBe(true);
    expect(hasFeature('ESTETICA', 'odontograma')).toBe(false);
    expect(hasFeature('ESTETICA', 'mapa_aplicacao')).toBe(true);
    expect(hasFeature('ODONTOLOGIA', 'mapa_aplicacao')).toBe(false);
    expect(otherSegmentMessage('odontograma')).toContain('odontologia');
    expect(otherSegmentMessage('mapa_aplicacao')).toContain('estética');
  });

  it('nada de dente nos termos, especialidades e catálogo da Estética', () => {
    const textos = [
      ...SEGMENT_TERMS.map((k) => term('ESTETICA', k)),
      ...specialtiesOf('ESTETICA'),
      ...initialCatalog('ESTETICA').flatMap((c) => [c.name, ...c.procedures.map((p) => p.name)]),
    ];
    expect(textos.filter((t) => DENTAL.test(t))).toEqual([]);
    expect(term('ESTETICA', 'profissional_conselho')).not.toBe('CRO');
    expect(councilsOf('ESTETICA')[0].value).not.toBe('CRO');
    expect(councilsOf('ODONTOLOGIA')[0].value).toBe('CRO');
  });

  it('o catálogo não repete nome (a clínica só pode ter um procedimento com cada nome)', () => {
    for (const s of SEGMENTS) {
      const nomes = initialCatalog(s).flatMap((c) => c.procedures.map((p) => p.name));
      expect(new Set(nomes).size).toBe(nomes.length);
      expect(new Set(initialCatalog(s).map((c) => c.name)).size).toBe(initialCatalog(s).length);
    }
  });

  it('lê o tipo do endereço', () => {
    expect(parseSegment('estetica')).toBe('ESTETICA');
    expect(parseSegment(' Estética ')).toBe('ESTETICA');
    expect(parseSegment('odontologia')).toBe('ODONTOLOGIA');
    expect(parseSegment('outra')).toBeNull();
    expect(parseSegment(undefined)).toBeNull();
  });
});

describe('conselho', () => {
  it('lê o texto antigo e monta de volta', () => {
    expect(parseRegistration('CRO-SP 12345')).toEqual({ council: 'CRO', councilUf: 'SP', councilNumber: '12345' });
    expect(parseRegistration('cro/sp: 12.345')).toEqual({ council: 'CRO', councilUf: 'SP', councilNumber: '12.345' });
    expect(formatRegistration(parseRegistration('CRO-SP 12345')!)).toBe('CRO-SP 12345');
    expect(parseRegistration('12345')).toBeNull();
    expect(parseRegistration('CRO 12345')).toBeNull();
    expect(parseRegistration('CRO-XX 12345')).toBeNull();
    expect(parseRegistration(null)).toBeNull();
  });

  it('número e UF andam juntos', () => {
    expect(readCouncil({ council: 'CRO' })).toEqual({ ok: true, value: null });
    expect(readCouncil({ council: 'CRO', councilNumber: '1' })).toMatchObject({ ok: false, field: 'councilUf' });
    expect(readCouncil({ council: 'CRO', councilUf: 'SP' })).toMatchObject({ ok: false, field: 'councilNumber' });
    expect(readCouncil({ council: 'OUTRO', councilNumber: '1', councilUf: 'SP' })).toMatchObject({ ok: false, field: 'council' });
    expect(readCouncil({ council: 'OUTRO', councilOther: 'crn', councilNumber: '9', councilUf: 'sp' })).toEqual({
      ok: true, value: { council: 'CRN', councilNumber: '9', councilUf: 'SP' },
    });
  });
});
