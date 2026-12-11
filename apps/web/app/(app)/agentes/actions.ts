'use server';

import { desligarLigacao, getTenantClient } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { centralAccess } from '@/flow/acesso';
import { decide, disconnect, FlowRecusou, setAgentStatus } from '@/flow/central';
import { erroDoFlow } from '@/flow/frases';
import { currentAccess } from '@/lib/guard';

export type Resposta = { ok: true } | { ok: false; erro: string };

const SEM_ACESSO: Resposta = { ok: false, erro: 'Você não tem acesso a essa decisão.' };

const falha = (error: unknown): Resposta => {
  console.error('[flow] não deu para escrever', error instanceof Error ? error.message : error);
  return { ok: false, erro: erroDoFlow(error instanceof FlowRecusou ? error.code : undefined) };
};

const INVALIDO: Resposta = { ok: false, erro: 'Pedido inválido.' };

/** Cada action confere de novo quem é, o cargo, a clínica e o que veio do navegador. */
export async function decidir(approvalId: string, decisao: 'approve' | 'reject', recado: string): Promise<Resposta> {
  const access = await centralAccess();
  if (!access) return SEM_ACESSO;
  if ((decisao !== 'approve' && decisao !== 'reject') || typeof recado !== 'string') return INVALIDO;
  try {
    await decide(access.accountId, approvalId, decisao, access.person, recado.trim() || undefined);
  } catch (error) {
    revalidatePath('/agentes');
    return falha(error);
  }
  // A faixa não espera o aviso do Flow.
  await getTenantClient(access.tenantId).flowApproval.updateMany({
    where: { approvalId, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
  revalidatePath('/agentes');
  return { ok: true };
}

export async function mudarAgente(agentId: string, status: 'active' | 'disabled'): Promise<Resposta> {
  const access = await centralAccess();
  if (!access) return SEM_ACESSO;
  if (status !== 'active' && status !== 'disabled') return INVALIDO;
  try {
    await setAgentStatus(access.accountId, agentId, status, access.person);
  } catch (error) {
    return falha(error);
  }
  revalidatePath('/agentes');
  return { ok: true };
}

/** Só o proprietário. A tela navega depois: sem a ligação, /agentes deixa de existir. */
export async function desconectar(): Promise<Resposta> {
  const [access, quem] = await Promise.all([centralAccess(), currentAccess()]);
  if (!access || quem?.role !== 'OWNER') return SEM_ACESSO;
  try {
    await disconnect(access.accountId, access.person);
  } catch (error) {
    // 404: o riaflo já não tinha essa conta ligada; falta desligar aqui.
    const jaDesligada = error instanceof FlowRecusou && (error.code === 'not_found' || error.code === 'http_404');
    if (!jaDesligada) return falha(error);
  }
  await desligarLigacao(access.tenantId, access.accountId, quem.userId);
  return { ok: true };
}
