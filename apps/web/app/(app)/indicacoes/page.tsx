import { notFound } from 'next/navigation';
import { prisma } from '@clinicaiq/db';
import { financeEnabled } from '@/fin/flag';
import { hasCapability } from '@/lib/access';
import { clinicTemplateView } from '@/lib/clinic-templates-sync';
import { referralsEnabled } from '@/lib/feature-flags';
import { addDays, dayToDate } from '@/lib/financeiro/dates';
import { requireCapability } from '@/lib/guard';
import { readRewardRule } from '@/lib/referrals';
import { loadReferrals } from '@/lib/referrals-server';
import { clinicToday } from '@/lib/tz';
import { ReferralsView } from './_components/referrals-view';

export const metadata = { title: 'Indicações' };

/** As recompensadas há mais tempo que isto só aparecem no relatório. */
const REWARDED_DAYS = 90;

/** Quem indicou quem, em que ponto a pessoa está e a recompensa. */
export default async function ReferralsPage() {
  const { tenantId } = await requireCapability('pacientes');
  if (!(await referralsEnabled(tenantId))) notFound();
  const hoje = clinicToday();
  const [showMoney, canConfigure, canUndo, wallet, tenant, modelo] = await Promise.all([
    hasCapability(tenantId, 'financeiro'),
    hasCapability(tenantId, 'configuracoes'),
    hasCapability(tenantId, 'fin_estornar'),
    financeEnabled(tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } }),
    clinicTemplateView(tenantId, 'REFERRAL'),
  ]);
  const referrals = await loadReferrals(tenantId, {
    where: { NOT: { stage: 'REWARDED', stageAt: { lt: dayToDate(addDays(hoje, -REWARDED_DAYS)) } } },
    showMoney,
    take: 500,
  });
  return (
    <div className="space-y-5 p-4 sm:p-6 lg:p-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Indicações</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Quem indicou quem. A etapa anda sozinha quando a pessoa agenda, aprova o orçamento e paga. A recompensa é a recepção que registra.</p>
      </header>
      <ReferralsView referrals={referrals} today={hoje} canConfigure={canConfigure} canUndo={canUndo} wallet={wallet} rule={readRewardRule(tenant?.settings)} thanksReady={modelo.hasApproved} />
    </div>
  );
}
