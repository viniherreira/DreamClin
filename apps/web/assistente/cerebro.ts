import 'server-only';

/** A chamada ao cérebro, o serviço que pensa. Ele não guarda nada: o histórico é nosso. */
import { cerebroConfig } from './acesso';
import type { Param } from './historico';

export interface Resposta {
  messages: Param[];
  text: string;
  tools: { name: string; ok: boolean }[];
  usage: { model: string; input: number; cache_read: number; cache_write: number; output: number };
  stop: 'done' | 'limit' | 'refused' | 'error';
}

export async function perguntarAoCerebro(pedido: {
  agentKey: string;
  person: { ref: string; name: string };
  today: string;
  messages: Param[];
}): Promise<Resposta> {
  const config = cerebroConfig();
  if (!config) throw new Error('cérebro não configurado');
  const res = await fetch(`${config.url}/v1/answer`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: 'assistente-da-equipe',
      agent_key: pedido.agentKey,
      person: pedido.person,
      today: pedido.today,
      messages: pedido.messages,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(58_000),
  });
  const body = (await res.json().catch(() => null)) as Resposta | null;
  // Só o status no erro: o corpo pode carregar a conversa.
  if (!res.ok || !body || !Array.isArray(body.messages) || typeof body.text !== 'string') {
    throw new Error(`cérebro respondeu ${res.status}`);
  }
  if (body.stop === 'error') throw new Error('cérebro não conseguiu responder');
  return body;
}
