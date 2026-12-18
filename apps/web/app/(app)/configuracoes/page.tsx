import { prisma } from '@clinicaiq/db';
import { getClinic, getBusinessHours } from './clinic-actions';
import { listProfessionals, suggestColor } from './professional-actions';
import { listTeam, listInvites } from './team-actions';
import { getPrivacySummary, listAudit } from './privacy-actions';
import { getMessageSettings, getWhatsAppTemplates } from './message-actions';
import { getDocumentSettings } from './document-actions';
import { getClinicTemplates } from './clinic-template-actions';
import { getResendSettings, getReviewSettings } from './followup-actions';
import { Suspense } from 'react';
import { SettingsView } from './_components/settings-view';
import { listUnitsForSettings } from './unit-actions';
import { getClinicRules, getPackageRules } from './rules-actions';
import { BillingPanel } from './_components/billing-panel';
import { CrmSeatsSection } from '@/components/crm-seats-section';

import { requireCapability } from '@/lib/guard';
import { cloudAccountSummary } from '@/lib/cloud-account-admin';
import { can } from '@/lib/permissions';
import { getTenantModules } from '@/lib/access';
import { finContext } from '@/fin/guard';
import { financeAdvanced } from '@/fin/flag';
import { clinicTypeEnabled, pacienteAgendaEnabled } from '@/lib/feature-flags';
export const metadata = { title: 'Configurações' };

export default async function ConfiguracoesPage() {
  const { role, tenantId } = await requireCapability('configuracoes');
  const modules = await getTenantModules(tenantId);

  const clinic = await getClinic();
  if (!clinic) return null; // requireOwner() redirects when there is no tenant

  const podeEquipe = can(role, 'equipe');
  const podePlano = can(role, 'planos');
  const podePrivacidade = can(role, 'privacidade');
  // Financeiro completo: as seções novas só para a clínica com a bandeira e para quem configura.
  const fin = await finContext();
  const finance = fin?.can('fin_config') ? { advanced: await financeAdvanced(tenantId) } : null;

  // As abas de administração nem são buscadas para quem não vai vê-las. Esconder
  // a aba mas mandar a lista da equipe junto no HTML seria esconder com a mão.
  const [professionals, suggestedColor, businessHours, team, privacy, audit, invites, messages, session, documents, units, rules, oficial, modelos] =
    await Promise.all([
      listProfessionals(),
      suggestColor(),
      getBusinessHours(),
      podeEquipe ? listTeam() : [],
      podePrivacidade ? getPrivacySummary() : null,
      podePrivacidade ? listAudit(50) : [],
      podeEquipe ? listInvites() : [],
      getMessageSettings(),
      prisma.whatsAppSession.findUnique({
        where: { tenantId: clinic.id },
        select: { status: true, phoneNumber: true },
      }),
      getDocumentSettings(),
      listUnitsForSettings(),
      getClinicRules(),
      cloudAccountSummary(clinic.id),
      getWhatsAppTemplates(),
    ]);
  const clinicTemplates = await getClinicTemplates();
  // Só existem com a agenda: clínica só com o CRM não tem consulta para confirmar nem avaliar.
  const [resend, review] = modules.clinic ? await Promise.all([getResendSettings(), getReviewSettings()]) : [null, null];
  const apiOficial = oficial?.active && oficial.status === 'CONNECTED';

  return (
    <SettingsView
      clinic={clinic}
      professionals={professionals}
      suggestedColor={suggestedColor}
      businessHours={businessHours}
      team={team}
      units={units}
      rules={rules}
      privacy={privacy}
      audit={audit}
      invites={invites}
      messages={messages}
      clinicTemplates={clinicTemplates}
      resend={resend}
      review={review}
      templates={modelos}
      documents={documents}
      podeEquipe={podeEquipe}
      podePlano={podePlano}
      podePrivacidade={podePrivacidade}
      agenda={modules.clinic}
      finance={finance}
      packageRules={await getPackageRules()}
      canChangeType={role === 'OWNER' && (await clinicTypeEnabled(tenantId))}
      patientAgenda={modules.clinic && (await pacienteAgendaEnabled(tenantId))}
      // Renderizado aqui, no servidor, e entregue pronto para a aba: busca
      // cobranças no Asaas e não pode virar componente de cliente. O Suspense
      // impede que a rede do Asaas segure as outras cinco abas.
      billing={
        podePlano ? (
          <Suspense
            fallback={<p className="text-sm text-muted-foreground">Carregando plano…</p>}
          >
            <BillingPanel />
          </Suspense>
        ) : null
      }
      crmSeats={podeEquipe ? <CrmSeatsSection /> : null}
      whatsapp={
        apiOficial
          ? { status: 'CONNECTED', phoneNumber: oficial.displayPhone, official: true }
          : { status: session?.status ?? 'DISCONNECTED', phoneNumber: session?.phoneNumber ?? null }
      }
    />
  );
}
