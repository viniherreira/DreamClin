import { auth } from '@clerk/nextjs/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@clinicaiq/db';
import { AppSidebar } from '@/components/app-sidebar';
import { financeEnabled } from '@/fin/flag';
import { pacienteAgendaEnabled, referralsEnabled } from '@/lib/feature-flags';
import { AppHeader } from '@/components/app-header';
import { SegmentProvider } from '@/components/segment-provider';
import { SubscriptionBanner } from '@/components/subscription-banner';
import { planScreens, type Space } from '@/components/module-switcher';
import { getTenantAccess, getTenantModules, hasCapability } from '@/lib/access';
import { hasAestheticTools } from '@/lib/aesthetic-server';
import { hasProsthetics } from '@/lib/prosthetics-server';
import { standingLabel } from '@/lib/subscription';
import { can } from '@/lib/permissions';
import { effectiveRights } from '@/lib/crm-rights';
import { conversationScope } from '@/crm/scope-rules';
import { getUnitContext } from '@/lib/units';
import { isPlatformAdminEmail } from '@/lib/platform-admin-server';
import { ESPACO_COOKIE } from '@/lib/platform-admin';

/** Os mesmos rótulos da tela de Equipe — o perfil precisa se chamar igual nos
 *  dois lugares, senão a pessoa não relaciona um com o outro. */
const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  RECEPTIONIST: 'Recepção',
  PROFESSIONAL: 'Profissional',
};

/**
 * A moldura do sistema logado: menu lateral, cabeçalho, aviso de cobrança.
 *
 * Os dois espaços — a gestão da clínica e o CRM — usam a mesma moldura e só
 * trocam o menu. O seletor entre eles só aparece para quem tem os dois: a
 * clínica contratou o CRM e o perfil da pessoa alcança `crm`.
 *
 * `guard` roda depois de saber quem é e o que a clínica tem, e antes de
 * desenhar qualquer coisa — é onde o layout do CRM barra quem não deveria
 * entrar.
 */
export async function AppShell({
  space,
  guard,
  children,
}: {
  space: Space;
  guard?: (ctx: { role: string; crm: boolean; seat: boolean; clinic: boolean }) => void;
  children: React.ReactNode;
}) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  // Quem está logado agora e a clínica dele, numa consulta só (clerkUserId é
  // único). Vem da mesma linha que decide as permissões, não do Clerk: assim o
  // nome no topo e o que a pessoa consegue fazer nunca divergem.
  const linha = await prisma.user.findUnique({
    where: { clerkUserId: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      crmSeat: true,
      crmRole: true,
      crmRights: true,
      crmAvailable: true,
      unitIds: true,
      active: true,
      tenant: { select: { id: true, name: true, segment: true } },
    },
  });
  if (!linha?.active) redirect('/onboarding');
  const { tenant, ...me } = linha;

  // Admin do DreamClin que também está numa clínica: escolhe, ao entrar, entre
  // o painel e a clínica. Uma vez por sessão do navegador.
  const platformAdmin = await isPlatformAdminEmail(me?.email);
  if (platformAdmin && !(await cookies()).get(ESPACO_COOKIE)) redirect('/escolher');

  // Acesso, módulos e bandeiras leem a mesma linha da assinatura (uma consulta, em cache).
  const [access, modules] = await Promise.all([
    getTenantAccess(tenant.id),
    getTenantModules(tenant.id),
  ]);

  const role = me?.role ?? '';
  const seat = Boolean(me?.crmSeat) || modules.crmWholeTeam;
  guard?.({ role, crm: modules.crm, seat, clinic: modules.clinic });
  const crmOnly = !modules.clinic;
  const finance = space === 'clinic' && (await financeEnabled(tenant.id));
  const patientAgenda = space === 'clinic' && (await pacienteAgendaEnabled(tenant.id));
  const products = space === 'clinic' && !crmOnly && (await hasAestheticTools(tenant.id)) && (await hasCapability(tenant.id, 'prontuario'));
  const prosthetics = space === 'clinic' && !crmOnly && (await hasProsthetics(tenant.id)) && (await hasCapability(tenant.id, 'prontuario'));
  const referrals = space === 'clinic' && !crmOnly && (await referralsEnabled(tenant.id));

  const entraNoCrm = modules.crm && seat && can(role, 'crm');
  // Cada plano vê só o que comprou (ver planScreens).
  const { showSwitcher, shownSpace } = planScreens({ clinic: modules.clinic, crm: modules.crm, entraNoCrm, space });
  // O quadro de permissões manda (o cargo é só o ponto de partida dele).
  const rights = effectiveRights(role, me?.crmRole, me?.crmRights);
  const crmManager = rights.config;

  // Conversas não lidas, no menu do CRM.
  const unread =
    shownSpace === 'crm' && entraNoCrm
      ? await prisma.conversation
          .count({
            where: {
              tenantId: tenant.id,
              status: { not: 'DECLINED' },
              unreadCount: { gt: 0 },
              // Atendente "só os dele" conta as suas e as sem responsável.
              ...(me && rights.leads.view === 'own' ? conversationScope({ userId: me.id, ownOnly: true }) : {}),
            },
          })
          .catch(() => 0)
      : 0;

  // Várias unidades: o seletor no topo (só no espaço da clínica; o CRM é da clínica toda).
  const unidades = space === 'clinic' ? await getUnitContext(tenant.id, me.id, me.unitIds) : null;
  const units =
    unidades?.multi && unidades.allowed.length > 1
      ? { current: unidades.current.id, options: unidades.allowed.map((u) => ({ id: u.id, name: u.name, address: u.address })) }
      : null;

  const menuRecolhido = (await cookies()).get('menu-recolhido')?.value;

  // `relative` + `overflow-clip`: os textos só para leitor de tela (sr-only, absolutos)
  // dentro das listas longas não podem esticar a página — a tela de Conversas
  // ficava com uma rolagem enorme e vazia embaixo.
  return (
    <SegmentProvider segment={tenant.segment}>
    <div className="relative flex h-[100dvh] overflow-clip bg-background print:block print:h-auto print:overflow-visible">
      <AppSidebar
        clinicName={tenant.name}
        role={role}
        space={shownSpace}
        showSwitcher={showSwitcher}
        counts={{ '/crm/conversas': unread }}
        crmOnly={crmOnly}
        crmManager={crmManager}
        finance={finance}
        patientAgenda={patientAgenda}
        products={products}
        prosthetics={prosthetics}
        referrals={referrals}
        standing={standingLabel(access)}
        collapsed={menuRecolhido === undefined ? undefined : menuRecolhido === '1'}
      />
      <div className="flex min-w-0 flex-1 flex-col print:block">
        <AppHeader
          clinicName={tenant.name}
          userName={me?.name?.trim() || me?.email || 'Usuário'}
          userEmail={me?.email ?? ''}
          role={role}
          roleLabel={ROLE_LABEL[role] ?? 'Sem perfil'}
          canConfig={can(me?.role, 'configuracoes')}
          canPlanos={can(me?.role, 'planos')}
          platformAdmin={platformAdmin}
          space={shownSpace}
          crmTheme={space === 'crm'}
          showSwitcher={showSwitcher}
          units={units}
          crmOnly={crmOnly}
          crmManager={crmManager}
          crmAvailable={shownSpace === 'crm' && entraNoCrm ? (me?.crmAvailable ?? true) : undefined}
          patientPalette={patientAgenda}
          finance={finance}
          products={products}
          prosthetics={prosthetics}
          referrals={referrals}
        />
        <div className="print:hidden">
          <SubscriptionBanner access={access} canManage={can(me?.role, 'planos')} />
        </div>
        <main id="main-content" className="flex-1 overflow-auto bg-canvas print:overflow-visible">
          {children}
        </main>
      </div>
    </div>
    </SegmentProvider>
  );
}
