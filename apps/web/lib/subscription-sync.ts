import 'server-only';
import { prisma } from '@clinicaiq/db';
import { GRACE_DAYS, resolveAccess } from './subscription';
import { stopComplimentaryBilling } from './complimentary';
import { syncBillingValue } from '@/crm/addon';
import { reconcileDifferences } from './plan-change';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReconcileResult {
  checked: number;
  changed: number;
  transitions: { tenantId: string; from: string; to: string }[];
}

/**
 * Alinha a coluna `status` das assinaturas com o que as datas dizem.
 *
 * Não é a fonte da verdade: `resolveAccess` recalcula a cada requisição, então
 * um dia sem rodar não solta acesso de graça nem bloqueia ninguém por engano. O
 * que isso compra é um `status` que bate com a realidade para quem lê a tabela
 * direto, e um lugar único para pendurar avisos de cobrança depois.
 */
export async function reconcileSubscriptions(now: Date = new Date()): Promise<ReconcileResult> {
  const subscriptions = await prisma.subscription.findMany({
    where: { status: { notIn: ['CANCELLED'] } },
    select: {
      id: true,
      tenantId: true,
      status: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      graceEndsAt: true,
      cancelledAt: true,
      complimentary: true,
      asaasSubscriptionId: true,
    },
  });

  const transitions: ReconcileResult['transitions'] = [];

  for (const sub of subscriptions) {
    // Cortesia que ainda tem cobrança viva no Asaas: encerrar lá. Falha aqui
    // não pode derrubar a reconciliação das outras clínicas.
    if (sub.complimentary) {
      await stopComplimentaryBilling(sub).catch((e) =>
        console.error('[cortesia] falha ao encerrar cobrança', sub.tenantId, e),
      );
    }

    // Valor da cobrança do plano (plano + CRM): pega o fim do teste grátis do CRM e
    // qualquer divergência com o Asaas. Só manda quando o valor mudou.
    await syncBillingValue(sub.tenantId, undefined, now).catch((e) =>
      console.error('[crm] valor da assinatura não sincronizado', sub.tenantId, e instanceof Error ? e.message : e),
    );

    // Diferenças de mudanças no meio do período: abre a do CRM quando o teste
    // grátis dele acaba, e remove as que ficaram sem pagamento.
    if (!sub.complimentary) {
      await reconcileDifferences(sub.tenantId, undefined, now).catch((e) =>
        console.error('[plano] diferenças não conferidas', sub.tenantId, e instanceof Error ? e.message : e),
      );
    }

    // Lido de novo: o webhook pode ter registrado um pagamento enquanto as
    // etapas acima conversavam com o Asaas. Decidir pela leitura do começo
    // podia gravar "atrasada" por cima de quem acabou de pagar.
    const atual = await prisma.subscription.findUnique({
      where: { id: sub.id },
      select: {
        status: true,
        trialEndsAt: true,
        currentPeriodEnd: true,
        graceEndsAt: true,
        cancelledAt: true,
        complimentary: true,
        asaasSubscriptionId: true,
      },
    });
    if (!atual) continue;

    const access = resolveAccess({ ...atual, billingLinked: Boolean(atual.asaasSubscriptionId) }, now);
    // Em dia, a tolerância antiga sai: senão, no próximo vencimento ela já
    // estaria vencida e a clínica perderia os dias de tolerância.
    const limparTolerancia = access.status === 'ACTIVE' && atual.graceEndsAt !== null;
    if (access.status === atual.status && !limparTolerancia) continue;

    // Só grava se ninguém mudou o status desde a leitura.
    const r = await prisma.subscription.updateMany({
      where: { id: sub.id, status: atual.status },
      data: {
        status: access.status,
        // Fixa a janela de tolerância na primeira vez que notamos o vencimento,
        // para ela não escorregar se a data do período for editada depois.
        ...(access.status === 'PAST_DUE' && !atual.graceEndsAt
          ? { graceEndsAt: new Date(atual.currentPeriodEnd.getTime() + GRACE_DAYS * DAY_MS) }
          : {}),
        ...(limparTolerancia ? { graceEndsAt: null } : {}),
      },
    });
    if (r.count === 0 || access.status === atual.status) continue;
    transitions.push({ tenantId: sub.tenantId, from: atual.status, to: access.status });
  }

  return { checked: subscriptions.length, changed: transitions.length, transitions };
}
