import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@clinicaiq/db';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { monthlyCentsOf, situacaoOf } from '@/lib/platform-stats';
import { PRODUCT_INFO, productOf } from '@/lib/products';
import { Badge, brl, dataBR, haQuanto, Kpi, Section, TIER_LABEL } from '../../_ui';
import { AdminActions } from './admin-actions';

export const metadata = { title: 'Clínica' };

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  RECEPTIONIST: 'Recepção',
  PROFESSIONAL: 'Profissional',
};

const CHARGE_LABEL: Record<string, string> = {
  PENDING: 'Em aberto',
  PAID: 'Paga',
  OVERDUE: 'Atrasada',
  REFUNDED: 'Estornada',
  CANCELLED: 'Cancelada',
};

const ACTION_LABEL: Record<string, string> = {
  ADMIN_COMPLIMENTARY_GRANTED: 'Cortesia concedida',
  ADMIN_COMPLIMENTARY_REMOVED: 'Cortesia retirada',
  ADMIN_TRIAL_EXTENDED: 'Teste estendido',
  ADMIN_CRM_ENABLED: 'CRM ligado',
  ADMIN_CRM_DISABLED: 'CRM desligado',
};

type PorMes = { mes: string; n: bigint }[];

/** Contagem por mês (Brasília) dos últimos 6 meses, de uma tabela fixa. */
async function usoPorMes(tenantId: string, desde: Date) {
  const [consultas, pacientes, leads] = await Promise.all([
    prisma.$queryRaw<PorMes>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes, count(*) AS n FROM appointments WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${desde} GROUP BY 1`,
    prisma.$queryRaw<PorMes>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes, count(*) AS n FROM patients WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${desde} GROUP BY 1`,
    prisma.$queryRaw<PorMes>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes, count(*) AS n FROM leads WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${desde} GROUP BY 1`,
  ]);
  const mapa = (rows: PorMes) => new Map(rows.map((r) => [r.mes, Number(r.n)]));
  return { consultas: mapa(consultas), pacientes: mapa(pacientes), leads: mapa(leads) };
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/**
 * A ficha de uma clínica: contato, equipe, assinatura, faturas, WhatsApp, uso
 * por mês e as ações do admin. Só contagens: nada de paciente, lead ou conversa.
 */
export default async function ClinicaAdminPage({ params }: { params: Promise<{ id: string }> }) {
  // De novo aqui, e não só no layout: numa navegação o Next pode renderizar só
  // esta página, sem passar pelo layout (renderização parcial).
  await requirePlatformAdmin();
  const { id } = await params;
  const now = new Date();
  const br = new Date(now.getTime() - 3 * 3_600_000);
  const meses = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - 5 + i, 1));
    return {
      chave: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: `${MESES[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`,
    };
  });
  const desde = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - 5, 1, 3));

  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      document: true,
      phone: true,
      email: true,
      city: true,
      state: true,
      createdAt: true,
      subscription: {
        select: {
          tier: true,
          status: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          graceEndsAt: true,
          cancelledAt: true,
          complimentary: true,
          complimentaryNote: true,
          asaasSubscriptionId: true,
          clinicEnabled: true,
          crmEnabled: true,
          crmTrialEndsAt: true,
          billedValueCents: true,
          plan: {
            select: {
              name: true,
              monthlyPriceCents: true,
              crmPackagePriceCents: true,
              crmOnlyPriceCents: true,
              crmIncludedSeats: true,
              crmSeatPriceCents: true,
            },
          },
        },
      },
    },
  });
  if (!tenant) notFound();

  const desde30 = new Date(now.getTime() - 30 * 86_400_000);
  const [equipe, faturas, whatsapp, pacientes, consultas, consultas30, leads, profissionais, historico, uso, ultimas] =
    await Promise.all([
      prisma.user.findMany({
        where: { tenantId: id },
        orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, email: true, role: true, active: true, crmSeat: true, createdAt: true },
      }),
      prisma.charge.findMany({
        where: { tenantId: id },
        orderBy: { dueDate: 'desc' },
        take: 12,
        select: { id: true, amountCents: true, status: true, dueDate: true, paidAt: true, invoiceUrl: true },
      }),
      prisma.whatsAppCloudAccount.findUnique({
        where: { tenantId: id },
        select: { displayPhone: true, verifiedName: true, status: true, active: true, lastError: true, connectedAt: true },
      }),
      prisma.patient.count({ where: { tenantId: id, deletedAt: null } }),
      prisma.appointment.count({ where: { tenantId: id } }),
      prisma.appointment.count({ where: { tenantId: id, createdAt: { gte: desde30 } } }),
      prisma.lead.count({ where: { tenantId: id, deletedAt: null } }),
      prisma.professional.count({ where: { tenantId: id, active: true } }),
      prisma.auditLog.findMany({
        where: { tenantId: id, action: { startsWith: 'ADMIN_' } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, action: true, metadata: true, createdAt: true },
      }),
      usoPorMes(id, desde),
      // Mesma conta da visão geral: auditoria, última consulta e último lead.
      Promise.all([
        prisma.auditLog.aggregate({ where: { tenantId: id }, _max: { createdAt: true } }),
        prisma.appointment.aggregate({ where: { tenantId: id }, _max: { createdAt: true } }),
        prisma.lead.aggregate({ where: { tenantId: id }, _max: { createdAt: true } }),
      ]),
    ]);
  const ultimaAtividade =
    ultimas
      .map((u) => u._max.createdAt)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

  const sub = tenant.subscription;
  const { situacao, daysLeft } = situacaoOf(sub, now);
  const produto = sub ? productOf(sub) : null;
  const ativos = equipe.filter((u) => u.active);
  const donos = ativos.filter((u) => u.role === 'OWNER');
  const podeEstender = Boolean(sub && !sub.complimentary && !sub.asaasSubscriptionId && sub.status !== 'CANCELLED');

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div>
        <Link href="/admin" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Visão geral
        </Link>
        <header className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{tenant.name}</h1>
          <Badge situacao={situacao} />
        </header>
        <p className="mt-1 text-sm text-muted-foreground">
          Criada em {dataBR.format(tenant.createdAt)}
          {(tenant.city || tenant.state) && ` · ${[tenant.city, tenant.state].filter(Boolean).join('/')}`}
          {' · '}última atividade {haQuanto(ultimaAtividade, now)}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Usuários ativos" value={String(ativos.length)} />
        <Kpi label="Profissionais" value={String(profissionais)} />
        <Kpi label="Pacientes" value={String(pacientes)} />
        <Kpi label="Consultas" value={String(consultas)} hint={`${consultas30} nos últimos 30 dias`} />
        <Kpi label="Leads" value={String(leads)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Contato">
          <dl className="space-y-2 text-sm">
            {donos.map((d) => (
              <div key={d.id}>
                <dt className="text-muted-foreground">Proprietário</dt>
                <dd>
                  {d.name} · <a href={`mailto:${d.email}`} className="text-primary hover:underline">{d.email}</a>
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-muted-foreground">Clínica</dt>
              <dd>
                {tenant.email ? <a href={`mailto:${tenant.email}`} className="text-primary hover:underline">{tenant.email}</a> : 'sem e-mail'}
                {' · '}
                {tenant.phone || 'sem telefone'}
              </dd>
            </div>
            {tenant.document && (
              <div>
                <dt className="text-muted-foreground">CPF/CNPJ</dt>
                <dd className="tabular-nums">{tenant.document}</dd>
              </div>
            )}
          </dl>
        </Section>

        <Section title="Assinatura">
          {sub ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Plano</dt>
                <dd>
                  {produto ? PRODUCT_INFO[produto].name : '—'} · {TIER_LABEL[sub.tier]}
                  {situacao !== 'cortesia' && ` · ${brl(monthlyCentsOf(sub))}/mês`}
                </dd>
              </div>
              {situacao === 'teste' && sub.trialEndsAt && (
                <div>
                  <dt className="text-muted-foreground">Teste termina</dt>
                  <dd>
                    {dataBR.format(sub.trialEndsAt)} ({daysLeft === 1 ? 'último dia' : `${daysLeft} dias`})
                  </dd>
                </div>
              )}
              {sub.complimentary && (
                <div>
                  <dt className="text-muted-foreground">Cortesia</dt>
                  <dd>{sub.complimentaryNote || 'sem motivo registrado'}</dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">Período atual até</dt>
                <dd>{dataBR.format(sub.currentPeriodEnd)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">CRM</dt>
                <dd>
                  {sub.crmEnabled ? 'Ligado' : 'Desligado'}
                  {sub.crmTrialEndsAt && ` · teste do CRM até ${dataBR.format(sub.crmTrialEndsAt)}`}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Asaas</dt>
                <dd>{sub.asaasSubscriptionId ? 'Assinatura criada' : 'Sem assinatura'}</dd>
              </div>
              {sub.cancelledAt && (
                <div>
                  <dt className="text-muted-foreground">Cancelada em</dt>
                  <dd>{dataBR.format(sub.cancelledAt)}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">A clínica não tem assinatura.</p>
          )}
        </Section>

        <Section title="Ações">
          {sub ? (
            <AdminActions
              tenantId={tenant.id}
              clinicName={tenant.name}
              complimentary={sub.complimentary}
              canExtendTrial={podeEstender}
              crmEnabled={sub.crmEnabled}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Sem assinatura, não há o que mudar por aqui.</p>
          )}
        </Section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Uso por mês">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 font-medium">Mês</th>
                <th scope="col" className="pb-2 text-right font-medium">Consultas criadas</th>
                <th scope="col" className="pb-2 text-right font-medium">Pacientes novos</th>
                <th scope="col" className="pb-2 text-right font-medium">Leads novos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {meses.map((m) => (
                <tr key={m.chave}>
                  <td className="py-2">{m.label}</td>
                  <td className="py-2 text-right tabular-nums">{uso.consultas.get(m.chave) ?? 0}</td>
                  <td className="py-2 text-right tabular-nums">{uso.pacientes.get(m.chave) ?? 0}</td>
                  <td className="py-2 text-right tabular-nums">{uso.leads.get(m.chave) ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="WhatsApp oficial">
          {whatsapp ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Número</dt>
                <dd>
                  {whatsapp.displayPhone || '—'}
                  {whatsapp.verifiedName && ` · ${whatsapp.verifiedName}`}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Situação</dt>
                <dd>
                  {!whatsapp.active ? 'Desativado' : whatsapp.status === 'CONNECTED' ? 'Conectado' : whatsapp.status === 'ERROR' ? 'Com erro' : 'Desconectado'}
                  {' · '}conectado em {dataBR.format(whatsapp.connectedAt)}
                </dd>
              </div>
              {whatsapp.lastError && (
                <div>
                  <dt className="text-muted-foreground">Último erro</dt>
                  <dd className="break-words text-red-700 dark:text-red-400">{whatsapp.lastError}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Ainda não conectou o WhatsApp oficial.</p>
          )}
        </Section>
      </div>

      <Section title={`Equipe (${ativos.length} ativos)`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 font-medium">Nome</th>
                <th scope="col" className="pb-2 font-medium">E-mail</th>
                <th scope="col" className="pb-2 font-medium">Perfil</th>
                <th scope="col" className="pb-2 font-medium">CRM</th>
                <th scope="col" className="pb-2 font-medium">Desde</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {equipe.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'text-muted-foreground'}>
                  <td className="py-2">
                    {u.name}
                    {!u.active && ' (removido)'}
                  </td>
                  <td className="py-2">{u.email}</td>
                  <td className="py-2">{ROLE_LABEL[u.role] ?? u.role}</td>
                  <td className="py-2">{u.crmSeat ? 'Sim' : '—'}</td>
                  <td className="py-2 tabular-nums">{dataBR.format(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Faturas">
          {faturas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma fatura ainda.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="pb-2 font-medium">Vencimento</th>
                  <th scope="col" className="pb-2 font-medium">Situação</th>
                  <th scope="col" className="pb-2 text-right font-medium">Valor</th>
                  <th scope="col" className="pb-2 text-right font-medium">Fatura</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {faturas.map((f) => {
                  const atrasada = f.status === 'OVERDUE' || (f.status === 'PENDING' && f.dueDate < now);
                  return (
                    <tr key={f.id}>
                      <td className="py-2 tabular-nums">{dataBR.format(f.dueDate)}</td>
                      <td className={`py-2 ${atrasada ? 'text-red-700 dark:text-red-400' : ''}`}>
                        {atrasada ? 'Atrasada' : (CHARGE_LABEL[f.status] ?? f.status)}
                        {f.paidAt && ` em ${dataBR.format(f.paidAt)}`}
                      </td>
                      <td className="py-2 text-right tabular-nums">{brl(f.amountCents)}</td>
                      <td className="py-2 text-right">
                        {f.invoiceUrl ? (
                          <a href={f.invoiceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                            Asaas
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="O que o admin mudou">
          {historico.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma ação pelo painel até agora.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {historico.map((h) => {
                const meta = (h.metadata ?? {}) as Record<string, unknown>;
                return (
                  <li key={h.id} className="py-2">
                    <span className="font-medium">{ACTION_LABEL[h.action] ?? h.action}</span>
                    {typeof meta.days === 'number' && ` (${meta.days} dias)`}
                    {typeof meta.note === 'string' && `: ${meta.note}`}
                    <span className="block text-xs text-muted-foreground">
                      {dataBR.format(h.createdAt)} · {typeof meta.by === 'string' ? meta.by : 'admin'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
