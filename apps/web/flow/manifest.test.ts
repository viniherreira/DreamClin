import { LEITURAS_DO_ASSISTENTE } from '@clinicaiq/db';
import { describe, expect, it, vi } from 'vitest';
import { MANIFEST, manifesto } from './manifest';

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

  it('diz onde autorizar a conexão, no endereço público do sistema', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://clinica.example/');
    expect(manifesto().connect).toEqual({
      authorize_url: 'https://clinica.example/riaflo/conectar',
      token_url: 'https://clinica.example/api/flow/oauth/token',
    });
    expect(manifesto().events).toEqual(
      expect.arrayContaining(['approval.requested', 'approval.resolved', 'connection.created', 'connection.disabled']),
    );
    vi.unstubAllEnvs();
  });

  it('o assistente recebe exatamente as consultas do manifesto', () => {
    const consultas = MANIFEST.tools.filter((t) => t.kind === 'read').map((t) => t.name);
    expect([...LEITURAS_DO_ASSISTENTE].sort()).toEqual(consultas.sort());
  });
});
