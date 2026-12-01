'use server';

import { getTenantClient } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { centralAccess } from '@/flow/acesso';
import { decide, FlowRecusou, setAgentStatus } from '@/flow/central';
import { erroDoFlow } from '@/flow/frases';

export type Resposta = { ok: true } | { ok: false; erro: string };

const SEM_ACESSO: Resposta = { ok: false, erro: 'Você não tem acesso a essa decisão.' };

const falha = (error: unknown): Resposta => {
  console.error('[flow] não deu para escrever', error instanceof Error ? error.message : error);
  return { ok: false, erro: erroDoFlow(error instanceof FlowRecusou ? error.code : undefined) };
};

/** Cada action confere de novo quem é, o cargo e a clínica. */
export async function decidir(approvalId: string, decisao: 'approve' | 'reject', recado: string): Promise<Resposta> {
  const access = await centralAccess();
  if (!access) return SEM_ACESSO;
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
  try {
    await setAgentStatus(access.accountId, agentId, status === 'active' ? 'active' : 'disabled', access.person);
  } catch (error) {
    return falha(error);
  }
  revalidatePath('/agentes');
  return { ok: true };
}
