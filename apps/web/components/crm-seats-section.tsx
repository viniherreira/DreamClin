import Link from 'next/link';
import { prisma } from '@clinicaiq/db';
import { currentAccess } from '@/lib/guard';
import { loadCrmAddon } from '@/crm/addon';
import { pendingDifference } from '@/lib/plan-change';
import { CRM_ELIGIBLE_ROLES } from '@/crm/billing';
import { formatCents } from '@/crm/format';
import { CrmSeatToggle } from './crm-addon-controls';

const PAPEL: Record<string, string> = { OWNER: 'Proprietário', ADMIN: 'Administrador', RECEPTIONIST: 'Recepção', PROFESSIONAL: 'Profissional' };

/**
 * "Acesso ao CRM" na aba Equipe: quem da equipe entra no CRM. O plano com CRM
 * inclui algumas pessoas e cobra as que passarem, então a chave diz quanto custa.
 */
export async function CrmSeatsSection() {
  const acesso = await currentAccess();
  if (!acesso) return null;
  const a = await loadCrmAddon(acesso.tenantId);

  // Sem o CRM (plano só Agenda), nada de CRM aparece na clínica.
  if (a.status === 'off') return null;

  if (a.status === 'complimentary') {
    return (
      <section aria-labelledby="crm-acesso" className="rounded-xl border border-border bg-surface p-4 text-sm shadow-card">
        <h2 id="crm-acesso" className="font-semibold">Acesso ao CRM</h2>
        <p className="mt-1 text-muted-foreground">
          Incluído na cortesia: toda a equipe entra no CRM. O cargo de cada um e a distribuição de leads ficam em{' '}
          <Link href="/crm/configuracoes#equipe" className="text-primary hover:underline">CRM › Configurações › Equipe e permissões</Link>.
        </p>
      </section>
    );
  }

  const pessoas = await prisma.user.findMany({
    where: { tenantId: acesso.tenantId, active: true, role: { in: [...CRM_ELIGIBLE_ROLES] } },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, role: true, crmSeat: true },
  });
  const esperando = new Set((await pendingDifference(acesso.tenantId))?.userIds ?? []);
  const custo =
    a.status === 'trial'
      ? 'grátis no teste'
      : a.packagePriceCents > 0
        ? `${a.includedSeats} no plano; a mais, ${formatCents(a.seatPriceCents)}/mês`
        : `${formatCents(a.seatPriceCents)}/mês`;

  return (
    <section aria-labelledby="crm-acesso" className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <h2 id="crm-acesso" className="text-sm font-semibold">Acesso ao CRM</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Quem tem a chave ligada entra no CRM{a.status === 'paid' ? ' e conta na cobrança do plano' : ''}.
        {a.status === 'paid' ? ' No meio de um período já pago, quem passa do que o plano cobre entra depois de paga a diferença, proporcional ao tempo que falta.' : ''}{' '}
        Cargos e distribuição de leads ficam em{' '}
        <Link href="/crm/configuracoes#equipe" className="text-primary hover:underline">CRM › Configurações › Equipe e permissões</Link>.
      </p>
      <ul className="mt-3 divide-y divide-border">
        {pessoas.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{p.name}</p>
              <p className="text-xs text-muted-foreground">{PAPEL[p.role] ?? p.role}</p>
            </div>
            <CrmSeatToggle userId={p.id} name={p.name} on={p.crmSeat} hint={custo} waiting={esperando.has(p.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
