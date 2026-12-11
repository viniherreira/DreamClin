/**
 * O que o DreamClin oferece ao Flow. Os `title` e as descrições aparecem para
 * a pessoa que aprova o pedido: linguagem comum.
 */
import { siteUrl } from '@/lib/company';

const text = (title: string, extra: object = {}) => ({ type: 'string', title, minLength: 1, ...extra });

const tool = (
  name: string,
  kind: 'read' | 'action',
  description: string,
  properties: Record<string, object> = {},
  required: string[] = [],
) => ({
  name,
  kind,
  description,
  input_schema: { type: 'object', additionalProperties: false, properties, required },
});

const dia = text('Dia', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const hora = text('Hora', { pattern: '^\\d{2}:\\d{2}$' });

const periodo = text('Início', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });

export const MANIFEST = {
  version: '2026-12-11',
  describe: true,
  events: ['approval.requested', 'approval.resolved', 'connection.created', 'connection.disabled'],
  tools: [
    tool('listar_profissionais', 'read', 'Lista os profissionais e as unidades.'),
    tool('listar_procedimentos', 'read', 'Lista os procedimentos e quanto tempo cada um leva.'),
    tool(
      'faturamento',
      'read',
      'Quanto a clínica recebeu num período, no total e por forma de pagamento. Valores em centavos.',
      { inicio: periodo, fim: text('Fim', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }) },
      ['inicio', 'fim'],
    ),
    tool(
      'saldo_devedor',
      'read',
      'Quem tem valor em aberto, do maior para o menor, com o primeiro nome e o número da ficha. Valores em centavos.',
      { pacienteId: text('Paciente') },
    ),
    tool('buscar_orcamentos', 'read', 'Orçamentos por situação, paciente, aprovados num período ou parados (enviados e sem resposta há pelo menos tantos dias). Valores em centavos.', {
      aprovadoDe: text('Aprovados desde', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
      aprovadoAte: text('Aprovados até', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
      situacao: text('Situação', { enum: ['rascunho', 'enviado', 'visto', 'aprovado', 'recusado', 'vencido'] }),
      pacienteId: text('Paciente'),
      paradosHaDias: { type: 'integer', title: 'Parados há quantos dias', minimum: 0 },
    }),
    tool('listar_leads', 'read', 'Contatos em negociação (leads), do mais novo para o mais antigo, com a etapa, o responsável e se esperam resposta da equipe.', {
      semResposta: { type: 'boolean', title: 'Só os sem resposta' },
      desde: text('Chegaram desde', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
    }),
    tool(
      'agenda_do_dia',
      'read',
      'Quem tem horário num dia, sem os cancelados.',
      { data: dia, profissionalId: text('Profissional') },
      ['data'],
    ),
    tool(
      'buscar_paciente',
      'read',
      'Procura pacientes pelo nome.',
      // O nome procurado é dado de paciente: o Flow entrega ao conector, mas não grava.
      { nome: text('Nome', { minLength: 3, 'x-flow-no-store': true }) },
      ['nome'],
    ),
    tool(
      'horarios_livres',
      'read',
      'Horários livres num dia ou em até 7 dias, de um profissional ou de todos. Use `ate` para ver a semana de uma vez.',
      {
        data: dia,
        ate: text('Até o dia', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
        profissionalId: text('Profissional'),
        procedimentoId: text('Procedimento'),
        unidadeId: text('Unidade'),
      },
      ['data'],
    ),
    tool('agendamentos_do_paciente', 'read', 'Próximos agendamentos de um paciente.', { pacienteId: text('Paciente') }, [
      'pacienteId',
    ]),
    tool(
      'criar_agendamento',
      'action',
      'Marcar um horário.',
      {
        pacienteId: text('Paciente'),
        profissionalId: text('Profissional'),
        data: dia,
        hora,
        procedimentoId: text('Procedimento'),
        unidadeId: text('Unidade'),
      },
      ['pacienteId', 'profissionalId', 'data', 'hora'],
    ),
    tool(
      'remarcar_agendamento',
      'action',
      'Mudar o horário de um agendamento.',
      { agendamentoId: text('Agendamento'), data: dia, hora },
      ['agendamentoId', 'data', 'hora'],
    ),
    tool('confirmar_agendamento', 'action', 'Confirmar um agendamento.', { agendamentoId: text('Agendamento') }, [
      'agendamentoId',
    ]),
    tool(
      'cancelar_agendamento',
      'action',
      'Cancelar um agendamento.',
      { agendamentoId: text('Agendamento'), motivo: text('Motivo', { maxLength: 200 }) },
      ['agendamentoId'],
    ),
  ],
};

/** O que o riaflo recebe: o manifesto e onde a pessoa autoriza a conexão. */
export const manifesto = () => ({
  ...MANIFEST,
  connect: {
    authorize_url: `${siteUrl()}/riaflo/conectar`,
    token_url: `${siteUrl()}/api/flow/oauth/token`,
  },
});
