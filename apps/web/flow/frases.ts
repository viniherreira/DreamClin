/**
 * O que o Flow devolve, em frases. Puro: recebe os nomes já lidos da clínica.
 * Datas e horas são de parede (lib/tz.ts).
 */

export interface AcaoFlow {
  id: string;
  tool: string;
  kind: string;
  status: string;
  args: Record<string, string | undefined>;
  reason: string;
  result: { ok?: boolean; outcome_unknown?: boolean; error?: { code?: string } } | null;
  created_at: string;
  agent: { id: string; name: string | null };
  tool_info: { description: string };
}

export interface PedidoFlow {
  id: string;
  expires_at: string;
  action: AcaoFlow;
}

export interface AgenteFlow {
  id: string;
  name: string;
  status: 'active' | 'disabled';
  rules: { tool: string; mode: string }[];
}

export interface FerramentaFlow {
  name: string;
  kind: string;
  description: string;
}

export interface Nomes {
  pacientes: Map<string, string>;
  profissionais: Map<string, string>;
  procedimentos: Map<string, string>;
  agendamentos: Map<string, { paciente: string; profissional: string; inicio: Date }>;
}

export type Tom = 'ok' | 'espera' | 'erro' | 'neutro';

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const pad = (n: number) => String(n).padStart(2, '0');
const semPonto = (texto: string) => texto.replace(/\.$/, '');
const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

function pedido(data?: string, hora?: string): Date | null {
  const d = new Date(`${data}T${hora}:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
const curto = (d: Date) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} às ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
const porExtenso = (d: Date) => `${DIAS[d.getUTCDay()]}, ${curto(d)}`;
const quando = (data?: string, hora?: string, formato = curto) => {
  const d = pedido(data, hora);
  return d ? formato(d) : 'horário inválido';
};

const VERBOS: Record<string, { fez: string; fazer: string; aprovar: string }> = {
  criar_agendamento: { fez: 'Marcou', fazer: 'marcar', aprovar: 'Aprovar marcação' },
  remarcar_agendamento: { fez: 'Remarcou', fazer: 'remarcar', aprovar: 'Aprovar remarcação' },
  confirmar_agendamento: { fez: 'Confirmou', fazer: 'confirmar', aprovar: 'Aprovar confirmação' },
  cancelar_agendamento: { fez: 'Cancelou', fazer: 'cancelar', aprovar: 'Aprovar cancelamento' },
};

const nomeDaFerramenta = (tool: string) => tool.slice(tool.indexOf('.') + 1);
const verboDe = (tool: string) => {
  const nome = nomeDaFerramenta(tool);
  return tool.startsWith('dreamclin.') && Object.hasOwn(VERBOS, nome) ? { nome, ...VERBOS[nome] } : null;
};

const paciente = (a: AcaoFlow, n: Nomes) => n.pacientes.get(a.args.pacienteId ?? '') ?? 'paciente não encontrado';
const procedimento = (a: AcaoFlow, n: Nomes) => n.procedimentos.get(a.args.procedimentoId ?? '')?.toLowerCase() ?? 'consulta';
const marcada = (a: AcaoFlow, n: Nomes) => n.agendamentos.get(a.args.agendamentoId ?? '');

function comecoDa(status: string, v: { fez: string; fazer: string }) {
  if (status === 'succeeded') return v.fez;
  if (status === 'pending_approval') return `Quer ${v.fazer}`;
  if (status === 'failed' || status === 'blocked') return `Tentou ${v.fazer}`;
  return `Pediu para ${v.fazer}`;
}

/** Uma linha da atividade. */
export function frase(a: AcaoFlow, n: Nomes): string {
  const v = verboDe(a.tool);
  if (!v) return semPonto(a.tool_info.description);
  const inicio = comecoDa(a.status, v);
  if (v.nome === 'criar_agendamento') {
    return `${inicio} ${procedimento(a, n)} de ${paciente(a, n)}, ${quando(a.args.data, a.args.hora)}`;
  }
  const ag = marcada(a, n);
  const qual = ag ? `a consulta de ${ag.paciente}` : 'uma consulta não encontrada';
  if (v.nome === 'remarcar_agendamento') return `${inicio} ${qual} para ${quando(a.args.data, a.args.hora)}`;
  return ag ? `${inicio} ${qual}, ${curto(ag.inicio)}` : `${inicio} ${qual}`;
}

/** O cartão de um pedido esperando decisão: nada mudou ainda na agenda. */
export function resumoPedido(a: AcaoFlow, n: Nomes): { titulo: string; linhas: string[]; aprovar: string } {
  const v = verboDe(a.tool);
  if (!v) return { titulo: semPonto(a.tool_info.description), linhas: [], aprovar: 'Aprovar' };
  if (v.nome === 'criar_agendamento') {
    const com = n.profissionais.get(a.args.profissionalId ?? '') ?? 'profissional não encontrado';
    return {
      titulo: `Marcar ${procedimento(a, n)} para ${paciente(a, n)}`,
      linhas: [`${maiuscula(quando(a.args.data, a.args.hora, porExtenso))} com ${com}`],
      aprovar: v.aprovar,
    };
  }
  const ag = marcada(a, n);
  if (!ag) return { titulo: `${maiuscula(v.fazer)} uma consulta não encontrada`, linhas: [], aprovar: v.aprovar };
  const atual = `${porExtenso(ag.inicio)} com ${ag.profissional}`;
  const linhas =
    v.nome === 'remarcar_agendamento'
      ? [`Hoje marcada: ${atual}`, `Novo horário: ${quando(a.args.data, a.args.hora, porExtenso)}`]
      : [maiuscula(atual)];
  if (v.nome === 'cancelar_agendamento' && a.args.motivo) linhas.push(`Motivo do cancelamento: ${a.args.motivo}`);
  return { titulo: `${maiuscula(v.fazer)} a consulta de ${ag.paciente}`, linhas, aprovar: v.aprovar };
}

const FALHAS: Record<string, string> = {
  slot_taken: 'Horário ocupado',
  blocked_slot: 'Horário bloqueado',
  outside_hours: 'Fora do expediente',
  past_time: 'Horário já passou',
  holiday: 'Feriado',
  person_required: 'Faltou saber quem pediu',
  forbidden: 'Perfil sem acesso',
  not_found: 'Cadastro não encontrado',
  invalid_state: 'Consulta já não estava em aberto',
  subscription_blocked: 'Assinatura com pendência',
  unit_required: 'Faltou a unidade',
  not_enabled: 'riaflo desligado na clínica',
};

const ESTADOS: Record<string, { rotulo: string; tom: Tom }> = {
  succeeded: { rotulo: 'Feito', tom: 'ok' },
  pending_approval: { rotulo: 'Esperando você', tom: 'espera' },
  executing: { rotulo: 'Em andamento', tom: 'espera' },
  rejected: { rotulo: 'Recusado', tom: 'neutro' },
  expired: { rotulo: 'Venceu sem decisão', tom: 'neutro' },
  canceled: { rotulo: 'Cancelado', tom: 'neutro' },
  blocked: { rotulo: 'Bloqueado pelas regras', tom: 'erro' },
};

export function estado(a: AcaoFlow): { rotulo: string; tom: Tom } {
  if (a.status === 'failed') {
    if (a.result?.outcome_unknown) return { rotulo: 'Incerto: confira a agenda', tom: 'erro' };
    return { rotulo: FALHAS[a.result?.error?.code ?? ''] ?? 'Não deu certo', tom: 'erro' };
  }
  return ESTADOS[a.status] ?? { rotulo: 'Em andamento', tom: 'neutro' };
}

const ACOES: Record<string, string> = {
  criar_agendamento: 'Marcar',
  remarcar_agendamento: 'Remarcar',
  confirmar_agendamento: 'Confirmar',
  cancelar_agendamento: 'Cancelar',
};

/**
 * O que o agente pode fazer, em rótulos curtos. As consultas viram uma linha
 * só; cada ação aparece com o próprio nome. Ferramenta sem regra não pode.
 */
export function permissoes(agente: AgenteFlow, ferramentas: FerramentaFlow[]) {
  const modo = new Map(agente.rules.map((r) => [r.tool, r.mode]));
  const grupo = (f: FerramentaFlow) => {
    const m = modo.get(f.name);
    return m === 'allow' ? 'sozinho' : m === 'approval' ? 'aprovacao' : 'naoPode';
  };
  const saida: Record<'sozinho' | 'aprovacao' | 'naoPode', string[]> = { sozinho: [], aprovacao: [], naoPode: [] };

  const consultas = ferramentas.filter((f) => f.kind === 'read');
  for (const destino of ['sozinho', 'aprovacao', 'naoPode'] as const) {
    const quantas = consultas.filter((f) => grupo(f) === destino).length;
    if (!quantas) continue;
    if (quantas < consultas.length) saida[destino].push(`Parte das consultas (${quantas} de ${consultas.length})`);
    else saida[destino].push('Consultar agenda e pacientes');
  }
  for (const f of ferramentas.filter((x) => x.kind !== 'read')) {
    saida[grupo(f)].push(ACOES[nomeDaFerramenta(f.name)] ?? semPonto(f.description));
  }
  return saida;
}

const ERROS: Record<string, string> = {
  approval_not_pending: 'Esse pedido já foi decidido.',
  approval_expired: 'O prazo desse pedido venceu.',
  agent_disabled: 'O agente está pausado. Reative-o para aprovar, ou recuse o pedido.',
};

export const erroDoFlow = (code: string | undefined) =>
  (code && ERROS[code]) || 'Não deu para falar com o riaflo. Tente de novo.';
