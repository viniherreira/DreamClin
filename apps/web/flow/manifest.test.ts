import { describe, expect, it } from 'vitest';
import { MANIFEST } from './manifest';

describe('manifesto do conector', () => {
  it('oferece a agenda do dia e os procedimentos como consultas', () => {
    const consultas = MANIFEST.tools.filter((t) => t.kind === 'read').map((t) => t.name);
    expect(consultas).toEqual(expect.arrayContaining(['agenda_do_dia', 'listar_procedimentos']));
  });

  it('pede ao Flow para não gravar o nome procurado', () => {
    const busca = MANIFEST.tools.find((t) => t.name === 'buscar_paciente')!;
    expect(busca.input_schema.properties.nome).toMatchObject({ 'x-flow-no-store': true });
    // O Flow só aceita a marca em consulta.
    expect(busca.kind).toBe('read');
  });

  it('as consultas de dinheiro só leem e avisam que os valores vêm em centavos', () => {
    for (const nome of ['faturamento', 'saldo_devedor', 'buscar_orcamentos']) {
      const t = MANIFEST.tools.find((x) => x.name === nome)!;
      expect(t.kind).toBe('read');
      expect(t.description).toContain('centavos');
    }
    expect(MANIFEST.tools.find((x) => x.name === 'listar_leads')!.kind).toBe('read');
  });
});
