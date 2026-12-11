import { describe, expect, it } from 'vitest';
import { erroDoFlow, estado, frase, permissoes, resumoPedido, type AcaoFlow, type Nomes } from './frases';

const nomes: Nomes = {
  pacientes: new Map([['pac1', 'Joana Fictícia']]),
  profissionais: new Map([['pro1', 'Dra. Teste']]),
  procedimentos: new Map([['proc1', 'Limpeza']]),
  agendamentos: new Map([
    ['ag1', { paciente: 'Joana Fictícia', profissional: 'Dra. Teste', inicio: new Date('2026-12-02T17:30:00Z') }],
  ]),
};

const acao = (tool: string, args: Record<string, string>, extra: Partial<AcaoFlow> = {}): AcaoFlow => ({
  id: 'act_1',
  tool: `dreamclin.${tool}`,
  kind: 'action',
  status: 'succeeded',
  args,
  reason: 'porque sim',
  result: { ok: true },
  created_at: '2026-12-01T15:00:00+00:00',
  agent: { id: 'agt_1', name: 'Secretaria virtual' },
  tool_info: { description: 'Marcar um horário.' },
  ...extra,
});

const criar = { pacienteId: 'pac1', profissionalId: 'pro1', data: '2026-12-02', hora: '11:00', procedimentoId: 'proc1' };

describe('frase da atividade', () => {
  it('conta o que foi feito, com paciente e horário', () => {
    expect(frase(acao('criar_agendamento', criar), nomes)).toBe('Marcou limpeza de Joana Fictícia, 02/12 às 11:00');
    expect(frase(acao('criar_agendamento', { ...criar, procedimentoId: '' }), nomes)).toBe(
      'Marcou consulta de Joana Fictícia, 02/12 às 11:00',
    );
    expect(frase(acao('confirmar_agendamento', { agendamentoId: 'ag1' }), nomes)).toBe(
      'Confirmou a consulta de Joana Fictícia, 02/12 às 17:30',
    );
    expect(frase(acao('cancelar_agendamento', { agendamentoId: 'ag1' }), nomes)).toBe(
      'Cancelou a consulta de Joana Fictícia, 02/12 às 17:30',
    );
  });

  it('remarcação mostra só o horário novo, que é o que o Flow guarda', () => {
    const r = acao('remarcar_agendamento', { agendamentoId: 'ag1', data: '2026-12-03', hora: '10:00' });
    expect(frase(r, nomes)).toBe('Remarcou a consulta de Joana Fictícia para 03/12 às 10:00');
  });

  it('o que não aconteceu não é contado como feito', () => {
    const args = { agendamentoId: 'ag1' };
    const com = (status: string) => frase(acao('cancelar_agendamento', args, { status }), nomes);
    expect(com('pending_approval')).toBe('Quer cancelar a consulta de Joana Fictícia, 02/12 às 17:30');
    expect(com('rejected')).toBe('Pediu para cancelar a consulta de Joana Fictícia, 02/12 às 17:30');
    expect(com('failed')).toBe('Tentou cancelar a consulta de Joana Fictícia, 02/12 às 17:30');
    expect(com('blocked')).toBe('Tentou cancelar a consulta de Joana Fictícia, 02/12 às 17:30');
  });

  it('identificador que não é desta clínica não vira nome', () => {
    const r = acao('cancelar_agendamento', { agendamentoId: 'de-outra' });
    expect(frase(r, nomes)).toBe('Cancelou uma consulta não encontrada');
    expect(frase(acao('criar_agendamento', { ...criar, pacienteId: 'x' }), nomes)).toContain('paciente não encontrado');
  });

  it('ferramenta de outro sistema usa a descrição dela', () => {
    const r = acao('x', {}, { tool: 'pix.cobrar', tool_info: { description: 'Cobrar por Pix.' } });
    expect(frase(r, nomes)).toBe('Cobrar por Pix');
  });
});

describe('estado', () => {
  const de = (status: string, result: AcaoFlow['result'] = null) => estado(acao('criar_agendamento', criar, { status, result }));

  it('em linguagem comum', () => {
    expect(de('succeeded')).toEqual({ rotulo: 'Feito', tom: 'ok' });
    expect(de('pending_approval')).toEqual({ rotulo: 'Esperando você', tom: 'espera' });
    expect(de('rejected')).toEqual({ rotulo: 'Recusado', tom: 'neutro' });
    expect(de('expired')).toEqual({ rotulo: 'Venceu sem decisão', tom: 'neutro' });
    expect(de('blocked')).toEqual({ rotulo: 'Bloqueado pelas regras', tom: 'erro' });
    expect(de('failed', { ok: false, error: { code: 'slot_taken' } })).toEqual({ rotulo: 'Horário ocupado', tom: 'erro' });
    expect(de('failed', { ok: false, error: { code: 'holiday' } })).toEqual({ rotulo: 'Feriado', tom: 'erro' });
    expect(de('failed', { ok: false, error: { code: 'not_enabled' } })).toEqual({ rotulo: 'riaflo desligado na clínica', tom: 'erro' });
    expect(de('failed', { ok: false, error: { code: 'outro' } })).toEqual({ rotulo: 'Não deu certo', tom: 'erro' });
  });

  it('resultado incerto manda conferir a agenda', () => {
    const r = de('failed', { ok: false, outcome_unknown: true, error: { code: 'connector_timeout' } });
    expect(r).toEqual({ rotulo: 'Incerto: confira a agenda', tom: 'erro' });
  });
});

describe('resumo do pedido', () => {
  it('diz o que o agente quer e em que consulta', () => {
    const r = resumoPedido(acao('cancelar_agendamento', { agendamentoId: 'ag1', motivo: 'vai viajar' }), nomes);
    expect(r).toEqual({
      titulo: 'Cancelar a consulta de Joana Fictícia',
      linhas: ['Quarta, 02/12 às 17:30 com Dra. Teste', 'Motivo do cancelamento: vai viajar'],
      aprovar: 'Aprovar cancelamento',
    });
  });

  it('remarcação mostra de onde para onde, porque nada mudou ainda', () => {
    const r = resumoPedido(acao('remarcar_agendamento', { agendamentoId: 'ag1', data: '2026-12-03', hora: '10:00' }), nomes);
    expect(r.linhas).toEqual(['Hoje marcada: quarta, 02/12 às 17:30 com Dra. Teste', 'Novo horário: quinta, 03/12 às 10:00']);
  });
});

describe('permissões do agente', () => {
  const ferramenta = (nome: string, kind: string) => ({ name: `dreamclin.${nome}`, kind, description: `Descrição de ${nome}.` });
  const ferramentas = [
    ferramenta('agenda_do_dia', 'read'),
    ferramenta('buscar_paciente', 'read'),
    ferramenta('criar_agendamento', 'action'),
    ferramenta('remarcar_agendamento', 'action'),
    ferramenta('cancelar_agendamento', 'action'),
    ferramenta('nova_acao', 'action'),
  ];
  const agente = (rules: [string, string][]) => ({
    id: 'agt_1',
    name: 'A',
    status: 'active' as const,
    rules: rules.map(([nome, mode]) => ({ tool: `dreamclin.${nome}`, mode })),
  });

  it('em rótulos curtos, nos três grupos, e o que não tem regra não pode', () => {
    const r = permissoes(
      agente([
        ['agenda_do_dia', 'allow'],
        ['buscar_paciente', 'allow'],
        ['cancelar_agendamento', 'approval'],
        ['criar_agendamento', 'deny'],
      ]),
      ferramentas,
    );
    expect(r).toEqual({
      sozinho: ['Consultar agenda e pacientes'],
      aprovacao: ['Cancelar'],
      naoPode: ['Marcar', 'Remarcar', 'Descrição de nova_acao'],
    });
  });

  it('consultas liberadas só em parte aparecem como parte', () => {
    const r = permissoes(agente([['agenda_do_dia', 'allow']]), ferramentas.slice(0, 2));
    expect(r).toEqual({ sozinho: ['Parte das consultas (1 de 2)'], aprovacao: [], naoPode: ['Parte das consultas (1 de 2)'] });
  });
});

describe('erro ao decidir', () => {
  it('explica o que aconteceu', () => {
    expect(erroDoFlow('approval_not_pending')).toBe('Esse pedido já foi decidido.');
    expect(erroDoFlow('approval_expired')).toBe('O prazo desse pedido venceu.');
    expect(erroDoFlow('agent_disabled')).toBe('O agente está pausado. Reative-o para aprovar, ou recuse o pedido.');
    expect(erroDoFlow(undefined)).toBe('Não deu para falar com o riaflo. Tente de novo.');
  });
});
