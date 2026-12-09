'use server';

import { revalidatePath } from 'next/cache';
import { currentAccess } from '@/lib/guard';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { prisma } from '@clinicaiq/db';
import { crmTurnOnMode, setCrmSeat, syncBillingValue, turnOffCrm, turnOnCrm } from '@/crm/addon';
import { CRM_ELIGIBLE_ROLES } from '@/crm/billing';
import { dropCrmDifferences, requestChange, type PendingDifference } from '@/lib/plan-change';

/**
 * Contratar e desligar o CRM (perfil `planos`) e dar acesso por pessoa
 * (perfil `equipe`). Cada mudança recalcula a cobrança do plano no Asaas; se o
 * Asaas falhar, a mudança vale e a rotina diária acerta o valor depois.
 *
 * No meio de um período já pago, ligar o CRM ou dar acesso a mais gente do que
 * o plano cobre abre a cobrança da diferença: a mudança vale quando ela é paga.
 */

type Result = { ok: true; message?: string; pending?: boolean } | { ok: false; message: string };

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O aviso de que a mudança espera o pagamento da diferença. */
function aguardando(o_que: string, c: PendingDifference): Result {
  return {
    ok: true,
    pending: true,
    message: `Para ${o_que}, pague a diferença de ${brl(c.amountCents)}, proporcional ao que falta do período já pago. A cobrança está em Configurações › Plano e a mudança vale assim que o pagamento for confirmado.`,
  };
}

async function sincronizar(tenantId: string) {
  try {
    await syncBillingValue(tenantId);
  } catch (error) {
    console.error('[crm] valor da assinatura não sincronizado', tenantId, error instanceof Error ? error.message : error);
  }
}

function refresh() {
  revalidatePath('/configuracoes');
  revalidatePath('/crm-indisponivel');
  revalidatePath('/crm');
  revalidatePath('/dashboard');
}

export async function turnOnCrmAction(): Promise<Result> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Sua sessão expirou. Entre de novo.' };
  const semPerfil = await capabilityBlocked(acesso.tenantId, 'planos');
  if (semPerfil) return { ok: false, message: semPerfil };
  const bloqueio = await writeBlocked(acesso.tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  // Já usou o teste de 14 dias: o CRM liga pagando. No meio de um período
  // pago, isso quer dizer pagar a diferença antes.
  if ((await crmTurnOnMode(acesso.tenantId)) === 'paid') {
    const pedido = await requestChange(acesso.tenantId, { type: 'crm', userId: acesso.userId });
    if (pedido.status === 'blocked') return { ok: false, message: pedido.message };
    if (pedido.status === 'pending') {
      refresh();
      return aguardando('ligar o CRM', pedido.charge);
    }
  }

  const r = await turnOnCrm(acesso.tenantId, acesso.userId);
  if (!r.ok) return r;
  await sincronizar(acesso.tenantId);
  refresh();
  return {
    ok: true,
    message:
      r.mode === 'trial'
        ? 'CRM ligado: 14 dias grátis. Você já tem acesso.'
        : r.mode === 'in-trial'
          ? 'CRM ligado no seu teste grátis: o plano passa a ser o Completo.'
        : r.mode === 'complimentary'
          ? 'CRM ligado, incluído na cortesia.'
          : 'CRM ligado. O valor do CRM entra na cobrança do plano.',
  };
}

export async function turnOffCrmAction(): Promise<Result> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Sua sessão expirou. Entre de novo.' };
  const semPerfil = await capabilityBlocked(acesso.tenantId, 'planos');
  if (semPerfil) return { ok: false, message: semPerfil };

  const r = await turnOffCrm(acesso.tenantId, acesso.userId);
  if (!r.ok) return r;
  // Sem o CRM, a cobrança de diferença dele (acesso, ou o CRM depois do teste) sai.
  await dropCrmDifferences(acesso.tenantId).catch((error) =>
    console.error('[crm] cobrança de diferença não removida', acesso.tenantId, error instanceof Error ? error.message : error),
  );
  await sincronizar(acesso.tenantId);
  refresh();
  return { ok: true, message: 'CRM desligado. Os leads ficam guardados se você religar.' };
}

export async function setCrmSeatAction(userId: string, on: boolean): Promise<Result> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Sua sessão expirou. Entre de novo.' };
  const semPerfil = await capabilityBlocked(acesso.tenantId, 'equipe');
  if (semPerfil) return { ok: false, message: semPerfil };
  const bloqueio = await writeBlocked(acesso.tenantId);
  if (bloqueio && on) return { ok: false, message: bloqueio };

  if (on) {
    // Quem passa do que o plano cobre paga a diferença antes de entrar.
    const alvo = await prisma.user.findFirst({
      where: { id: userId, tenantId: acesso.tenantId, active: true, crmSeat: false, role: { in: [...CRM_ELIGIBLE_ROLES] } },
      select: { name: true },
    });
    if (alvo) {
      const pedido = await requestChange(acesso.tenantId, { type: 'seats', userIds: [userId], actorId: acesso.userId });
      if (pedido.status === 'blocked') return { ok: false, message: pedido.message };
      if (pedido.status === 'pending') {
        refresh();
        return aguardando(`dar acesso ao CRM a ${alvo.name}`, pedido.charge);
      }
    }
  }

  const r = await setCrmSeat(acesso.tenantId, acesso.userId, userId, on);
  if (!r.ok) return r;
  await sincronizar(acesso.tenantId);
  refresh();
  return { ok: true };
}
