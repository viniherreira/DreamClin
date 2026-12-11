import { describe, expect, it } from 'vitest';
import { fillEmptyAnamnesisItems } from './questionnaire';

describe('questionário na anamnese', () => {
  it('só preenche as perguntas em branco, sem trocar a resposta do dentista', () => {
    const dentista = {
      alergia: { value: 'yes', detail: 'penicilina' },
      diabetes: { value: 'no' },
      gestante: { detail: 'de 3 meses' },
      fumante: {},
    };
    const doLink = {
      alergia: { value: 'no' as const },
      diabetes: { value: 'yes' as const },
      gestante: { value: 'no' as const },
      fumante: { value: 'yes' as const },
      hipertensao: { value: 'yes' as const, detail: 'toma remédio' },
    };
    const { items, added } = fillEmptyAnamnesisItems(dentista, doLink);
    expect(items).toEqual({
      alergia: { value: 'yes', detail: 'penicilina' },
      diabetes: { value: 'no' },
      gestante: { detail: 'de 3 meses' },
      fumante: { value: 'yes' },
      hipertensao: { value: 'yes', detail: 'toma remédio' },
    });
    expect(added).toBe(2);
  });

  it('anamnese vazia recebe tudo', () => {
    expect(fillEmptyAnamnesisItems(undefined, { alergia: { value: 'no' } })).toEqual({ items: { alergia: { value: 'no' } }, added: 1 });
  });
});
