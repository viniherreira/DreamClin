import { notFound } from 'next/navigation';
import { prisma } from '@clinicaiq/db';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { ADMIN_ACTION_LABEL } from '@/lib/platform-stats-server';
import { healthOf } from '@/lib/platform-health';
import { monthlyCentsOf, situacaoOf } from '@/lib/platform-stats';
import { PRODUCT_INFO, productOf } from '@/lib/products';
import { termLabel } from '@/lib/terms';
import { Badge, brl, Card, dataBR, haQuanto, HealthBadge, PageHeader, PAGINA, Section, TH, TIER_LABEL } from '../../_ui';
import { AdminActions } from './admin-actions';
import { AdminNotes } from './admin-notes';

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
          termMonths: true,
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
  const [equipe, faturas, whatsapp, pacientes, consultas, consultas30, leads, profissionais, historico, uso, ultimas, notas] =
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
      prisma.adminNote.findMany({
        where: { tenantId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, body: true, authorEmail: true, createdAt: true },
      }),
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

  const saude = healthOf(
    {
      situacao,
      lastActivityAt: ultimaAtividade,
      product: produto,
      leads,
      appointments30d: consultas30,
      activeUsers: ativos.length,
      professionals: profissionais,
      whatsappConnected: Boolean(whatsapp?.active && whatsapp.status === 'CONNECTED'),
    },
    now,
  );
  const quando = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const usoMax = Math.max(1, ...meses.map((m) => uso.consultas.get(m.chave) ?? 0));
  const numeros = [
    { label: 'Usuários ativos', valor: ativos.length },
    { label: 'Profissionais', valor: profissionais },
    { label: 'Pacientes', valor: pacientes },
    { label: 'Consultas', valor: consultas, hint: `${consultas30} em 30 dias` },
    { label: 'Leads', valor: leads },
  ];

  return (
    <div className={PAGINA}>
      <PageHeader
        crumbs={[
          { href: '/admin', label: 'Painel' },
          { href: '/admin/clinicas', label: 'Clínicas' },
        ]}
        title={
          <span className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
            {tenant.name}
            <span className="text-base font-normal">
              <Badge situacao={situacao} />
            </span>
          </span>
        }
        description={
          <>
            Criada em {dataBR.format(tenant.createdAt)}
            {(tenant.city || tenant.state) && ` · ${[tenant.city, tenant.state].filter(Boolean).join('/')}`}
            {' · '}último uso {haQuanto(ultimaAtividade, now)}
          </>
        }
      />

      <Card>
        <dl className="grid grid-cols-2 divide-border sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
          {numeros.map((n) => (
            <div key={n.label} className="px-5 py-4">
              <dt className="text-sm text-muted-foreground">{n.label}</dt>
              <dd className="mt-1 text-2xl font-medium tabular-nums tracking-tight text-heading">{n.valor}</dd>
              {n.hint && <dd className="text-xs text-muted-foreground">{n.hint}</dd>}
            </div>
          ))}
        </dl>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section title="Assinatura e contato">
            <div className="grid gap-6 sm:grid-cols-2">
              {sub ? (
                <dl className="space-y-3 text-sm">
                  <Campo rotulo="Plano">
                    {produto ? PRODUCT_INFO[produto].name : '-'} · {TIER_LABEL[sub.tier]}
                    {situacao !== 'cortesia' && (
                      <span className="tabular-nums"> · {brl(monthlyCentsOf(sub))}/mês · plano de {termLabel(sub.termMonths)}</span>
                    )}
                  </Campo>
                  {situacao === 'teste' && sub.trialEndsAt && (
                    <Campo rotulo="Teste termina">
                      {dataBR.format(sub.trialEndsAt)} ({daysLeft === 1 ? 'último dia' : `${daysLeft} dias`})
                    </Campo>
                  )}
                  {sub.complimentary && <Campo rotulo="Cortesia">{sub.complimentaryNote || 'sem motivo registrado'}</Campo>}
                  <Campo rotulo="Período atual até">{dataBR.format(sub.currentPeriodEnd)}</Campo>
                  <Campo rotulo="CRM">
                    {sub.crmEnabled ? 'Ligado' : 'Desligado'}
                    {sub.crmTrialEndsAt && ` · teste do CRM até ${dataBR.format(sub.crmTrialEndsAt)}`}
                  </Campo>
                  <Campo rotulo="Asaas">{sub.asaasSubscriptionId ? 'Assinatura criada' : 'Sem assinatura'}</Campo>
                  {sub.cancelledAt && <Campo rotulo="Cancelada em">{dataBR.format(sub.cancelledAt)}</Campo>}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">A clínica não tem assinatura</p>
              )}
              <dl className="space-y-3 text-sm sm:border-l sm:border-border sm:pl-6">
                {donos.map((d) => (
                  <Campo key={d.id} rotulo="Proprietário">
                    {d.name}
                    <a href={`mailto:${d.email}`} className="block truncate text-primary hover:underline">
                      {d.email}
                    </a>
                  </Campo>
                ))}
                <Campo rotulo="Clínica">
                  {tenant.email ? (
                    <a href={`mailto:${tenant.email}`} className="block truncate text-primary hover:underline">
                      {tenant.email}
                    </a>
                  ) : (
                    <span className="block text-muted-foreground">sem e-mail</span>
                  )}
                  <span className="tabular-nums">{tenant.phone || <span className="text-muted-foreground">sem telefone</span>}</span>
                </Campo>
                {tenant.document && (
                  <Campo rotulo="CPF/CNPJ">
                    <span className="font-mono text-xs tabular-nums">{tenant.document}</span>
                  </Campo>
                )}
              </dl>
            </div>
          </Section>

          <Section title="Uso por mês" meta="últimos 6 meses">
            <table className="w-full text-sm">
              <thead className="text-left">
                <tr>
                  <th scope="col" className={TH}>Mês</th>
                  <th scope="col" className={`${TH} w-[40%]`}>Consultas criadas</th>
                  <th scope="col" className={`${TH} text-right`}>Pacientes novos</th>
                  <th scope="col" className={`${TH} text-right`}>Leads novos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {meses.map((m, i) => {
                  const n = uso.consultas.get(m.chave) ?? 0;
                  const atual = i === meses.length - 1;
                  return (
                    <tr key={m.chave}>
                      <td className={`py-2 ${atual ? '' : 'text-muted-foreground'}`}>{m.label}</td>
                      <td className="py-2">
                        <span className="flex items-center gap-3">
                          <span className="w-8 text-right tabular-nums">{n}</span>
                          <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
                            <span
                              className={`block h-full rounded-full ${atual ? 'bg-primary' : 'bg-border-strong'}`}
                              style={{ width: `${(n / usoMax) * 100}%` }}
                            />
                          </span>
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{uso.pacientes.get(m.chave) ?? 0}</td>
                      <td className="py-2 text-right tabular-nums">{uso.leads.get(m.chave) ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>

          <Section title="Equipe" meta={`${ativos.length} ativos`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left">
                  <tr>
                    <th scope="col" className={TH}>Nome</th>
                    <th scope="col" className={TH}>E-mail</th>
                    <th scope="col" className={TH}>Perfil</th>
                    <th scope="col" className={TH}>CRM</th>
                    <th scope="col" className={TH}>Desde</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {equipe.map((u) => (
                    <tr key={u.id} className={u.active ? '' : 'text-muted-foreground'}>
                      <td className="py-2">
                        {u.name}
                        {!u.active && <span className="ml-1 text-xs">(removido)</span>}
                      </td>
                      <td className="py-2">{u.email}</td>
                      <td className="py-2">{ROLE_LABEL[u.role] ?? u.role}</td>
                      <td className="py-2">{u.crmSeat ? 'Sim' : <span className="text-muted-foreground">-</span>}</td>
                      <td className="py-2 font-mono text-xs tabular-nums text-muted-foreground">{dataBR.format(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Faturas" meta={faturas.length ? 'últimas 12' : undefined}>
            {faturas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma fatura ainda</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left">
                  <tr>
                    <th scope="col" className={TH}>Vencimento</th>
                    <th scope="col" className={TH}>Situação</th>
                    <th scope="col" className={`${TH} text-right`}>Valor</th>
                    <th scope="col" className={`${TH} text-right`}>Fatura</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {faturas.map((f) => {
                    const atrasada = f.status === 'OVERDUE' || (f.status === 'PENDING' && f.dueDate < now);
                    return (
                      <tr key={f.id}>
                        <td className="py-2 tabular-nums">{dataBR.format(f.dueDate)}</td>
                        <td className={`py-2 ${atrasada ? 'text-destructive' : ''}`}>
                          {atrasada ? 'Atrasada' : (CHARGE_LABEL[f.status] ?? f.status)}
                          {f.paidAt && <span className="text-muted-foreground"> em {dataBR.format(f.paidAt)}</span>}
                        </td>
                        <td className="py-2 text-right tabular-nums">{brl(f.amountCents)}</td>
                        <td className="py-2 text-right">
                          {f.invoiceUrl ? (
                            <a href={f.invoiceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                              Abrir no Asaas
                            </a>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Section>
        </div>

        <aside className="space-y-6">
          <Section title="Saúde">
            <HealthBadge health={saude} />
            {saude.motivos.length > 0 ? (
              <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
                {saude.motivos.map((m) => (
                  <li key={m} className="flex gap-2">
                    <span aria-hidden="true">-</span>
                    {m}
                  </li>
                ))}
              </ul>
            ) : (
              saude.score !== null && <p className="mt-3 text-sm text-muted-foreground">Usa o sistema, tem equipe, WhatsApp e cobrança em dia</p>
            )}
          </Section>

          <Section title="Notas internas" meta={notas.length || undefined}>
            <AdminNotes
              tenantId={tenant.id}
              notas={notas.map((n) => ({ id: n.id, body: n.body, authorEmail: n.authorEmail, quando: quando.format(n.createdAt) }))}
            />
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
              <p className="text-sm text-muted-foreground">Sem assinatura, não há o que mudar por aqui</p>
            )}
          </Section>

          <Section title="WhatsApp oficial">
            {whatsapp ? (
              <dl className="space-y-3 text-sm">
                <Campo rotulo="Número">
                  <span className="tabular-nums">{whatsapp.displayPhone || '-'}</span>
                  {whatsapp.verifiedName && <span className="block text-muted-foreground">{whatsapp.verifiedName}</span>}
                </Campo>
                <Campo rotulo="Situação">
                  {!whatsapp.active
                    ? 'Desativado'
                    : whatsapp.status === 'CONNECTED'
                      ? 'Conectado'
                      : whatsapp.status === 'ERROR'
                        ? 'Com erro'
                        : 'Desconectado'}
                  <span className="text-muted-foreground"> desde {dataBR.format(whatsapp.connectedAt)}</span>
                </Campo>
                {whatsapp.lastError && (
                  <Campo rotulo="Último erro">
                    <span className="break-words text-destructive">{whatsapp.lastError}</span>
                  </Campo>
                )}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">Ainda não conectou o WhatsApp oficial</p>
            )}
          </Section>

          <Section title="O que o admin mudou">
            {historico.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma ação pelo painel até agora</p>
            ) : (
              <ol className="space-y-3 border-l border-border pl-4 text-sm">
                {historico.map((h) => {
                  const meta = (h.metadata ?? {}) as Record<string, unknown>;
                  return (
                    <li key={h.id} className="relative">
                      <span className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full border-2 border-surface bg-border-strong" aria-hidden="true" />
                      <span className="font-medium">{ADMIN_ACTION_LABEL[h.action] ?? h.action}</span>
                      {typeof meta.days === 'number' && ` (${meta.days} dias)`}
                      {typeof meta.note === 'string' && <span className="text-muted-foreground">: {meta.note}</span>}
                      <span className="block font-mono text-xs text-muted-foreground">
                        {dataBR.format(h.createdAt)} · {typeof meta.by === 'string' ? meta.by : 'admin'}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
        </aside>
      </div>
    </div>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
