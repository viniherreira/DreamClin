import 'server-only';

/**
 * Chamadas ao Flow para a central de agentes. A chave de conector fica no
 * servidor. Decidir e pausar só a partir do clique de uma pessoa autorizada:
 * o Flow confia na identidade que mandamos.
 */
import { flowConfig } from './config';
import type { AcaoFlow, AgenteFlow, FerramentaFlow, PedidoFlow } from './frases';

export interface Pessoa {
  ref: string;
  name: string;
}

export class FlowIndisponivel extends Error {}
export class FlowRecusou extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function call<T>(accountId: string, path: string, method = 'GET', body?: object): Promise<T> {
  const config = flowConfig();
  if (!config) throw new FlowIndisponivel('riaflo não configurado');
  let res: Response;
  try {
    res = await fetch(`${config.url}/v1/connector/accounts/${encodeURIComponent(accountId)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.connectorKey}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new FlowIndisponivel('sem resposta');
  }
  if (res.status === 204) return undefined as T;
  const answer = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (res.ok && answer) return answer as T;
  if (res.status >= 400 && res.status < 500) throw new FlowRecusou(answer?.error?.code ?? `http_${res.status}`);
  throw new FlowIndisponivel(`HTTP ${res.status}`);
}

/** O id vai no caminho: só o formato do Flow passa. */
function id(prefix: 'apr' | 'agt' | 'act', value: string): string {
  if (!new RegExp(`^${prefix}_[0-9a-f]{32}$`).test(value)) throw new FlowRecusou('not_found');
  return value;
}

const person = (p: Pessoa) => ({ ref: p.ref.slice(0, 100), name: p.name.slice(0, 100) });

export const listApprovals = async (accountId: string) =>
  (await call<{ data: PedidoFlow[] }>(accountId, '/approvals')).data;

export const listActions = (accountId: string, depois?: string) =>
  call<{ data: AcaoFlow[]; has_more: boolean }>(
    accountId,
    // `depois` vem do endereço da página: fora do formato, começa do começo.
    `/actions?kind=action${depois ? `&starting_after=${encodeURIComponent(depois)}` : ''}`,
  );

export const listAgents = (accountId: string) =>
  call<{ agents: AgenteFlow[]; tools: FerramentaFlow[] }>(accountId, '/agents');

export const decide = async (
  accountId: string,
  approvalId: string,
  decision: 'approve' | 'reject',
  quem: Pessoa,
  note?: string,
) =>
  call(accountId, `/approvals/${id('apr', approvalId)}/${decision === 'approve' ? 'approve' : 'reject'}`, 'POST', {
    person: person(quem),
    ...(note ? { note: note.slice(0, 500) } : {}),
  });

export const setAgentStatus = async (accountId: string, agentId: string, status: 'active' | 'disabled', quem: Pessoa) =>
  call(accountId, `/agents/${id('agt', agentId)}`, 'PATCH', { person: person(quem), status });

/** Desliga a conta desta clínica no riaflo. Só a partir do clique do proprietário. */
export const disconnect = (accountId: string, quem: Pessoa) =>
  call<void>(accountId, '/disconnect', 'POST', { person: person(quem) });
