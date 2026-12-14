import Link from 'next/link';
import { prisma } from '@clinicaiq/db';
import { currentAccess } from '@/lib/guard';
import { can } from '@/lib/permissions';
import { CRM_TRIAL_WARNING_DAYS, trialDaysLeft, trialEndLabel } from '@/crm/billing';
import { pendingDifference } from '@/lib/plan-change';
import { GRACE_DAYS } from '@/lib/subscription';

/**
 * Aviso de fim do teste grátis, nos últimos dias, para quem cuida do plano.
 * Some sozinho fora do teste. Nunca derruba a tela: erro aqui vira nada.
 *
 * Quando o teste acaba no meio de um período já pago, o aviso passa a ser o da
 * diferença: sem o pagamento, o CRM é desligado (os leads ficam guardados).
 */
export async function CrmTrialBanner() {
  try {
    const acesso = await currentAccess();
    if (!acesso || !can(acesso.role, 'planos')) return null;
    const sub = await prisma.subscription.findUnique({
      where: { tenantId: acesso.tenantId },
      select: { crmEnabled: true, crmTrialEndsAt: true, complimentary: true },
    });
    const dias = trialDaysLeft(sub);
    if (dias === null && sub?.crmEnabled && !sub.complimentary) {
      const diferenca = await pendingDifference(acesso.tenantId);
      if (diferenca?.type === 'coverage') {
        const limite = new Date(new Date(diferenca.dueDate).getTime() + GRACE_DAYS * 86_400_000);
        const valor = (diferenca.amountCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        return (
          <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100 sm:px-6">
            O teste grátis do CRM terminou. Para continuar com o CRM, pague a diferença de {valor} até{' '}
            {new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' }).format(limite)}. Sem o pagamento, o CRM é
            desligado e os leads ficam guardados.{' '}
            <Link href="/configuracoes#plano" className="font-medium underline underline-offset-2">Pagar agora</Link>
          </div>
        );
      }
    }
    if (dias === null || dias > CRM_TRIAL_WARNING_DAYS) return null;

    return (
      <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100 sm:px-6">
        O teste grátis do CRM termina {trialEndLabel(sub!.crmTrialEndsAt!)}. Depois, o CRM entra na cobrança do plano.{' '}
        <Link href="/configuracoes#plano" className="font-medium underline underline-offset-2">Ver o plano</Link>
      </div>
    );
  } catch {
    return null;
  }
}
