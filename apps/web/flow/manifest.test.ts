import { describe, expect, it } from 'vitest';
import { MANIFEST } from './manifest';

describe('manifesto do conector', () => {
  it('pede ao Flow para não gravar o nome procurado', () => {
    const busca = MANIFEST.tools.find((t) => t.name === 'buscar_paciente')!;
    expect(busca.input_schema.properties.nome).toMatchObject({ 'x-flow-no-store': true });
    // O Flow só aceita a marca em consulta.
    expect(busca.kind).toBe('read');
  });
});
