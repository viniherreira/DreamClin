'use client';

import { useActionState, useEffect, useState } from 'react';
import { useTransition } from '@/components/use-transition';
import { useRouter } from 'next/navigation';
import { updateClinic, updateBusinessHours, type ClinicFormState, type DayHours } from '../clinic-actions';
import { toggleProfessionalActive, deleteProfessional } from '../professional-actions';
import Link from 'next/link';
import { ProfessionalModal, type ProfessionalModalData } from './professional-modal';
import { ScheduleModal } from './schedule-modal';
import { SettingsLayout, type SettingsSection } from './settings-layout';
import { AgendaRulesPanel } from './agenda-rules-panel';
import { PaymentMethodsPanel } from './payment-methods-panel';
import { CostCentersPanel, FinanceAccountsPanel, FinanceCategoriesPanel } from './finance-structure-panels';
import { FinanceContactsPanel, FinanceMethodsPanel, FinancePermissionsPanel, FinanceRulesPanel } from './finance-rules-panels';
import { FinanceCommissionPanel } from './finance-commission-panel';
import { FinanceCollectionPanel } from './finance-collection-panel';
import { PatientCustomFieldsPanel, PatientOriginsPanel, PatientRulesPanel } from './patients-panels';
import { DocumentTemplatesPanel, FolderDefaultsPanel, QuestionnairesPanel } from './docs-panels';
import { CancelReasonsPanel } from './cancel-reasons-panel';
import { CareTypesPanel, HolidaysPanel, ResourcesPanel } from './agenda-config-panels';
import { SchedulesPanel } from './schedules-panel';
import type { AgendaRules } from '@/lib/agenda-rules';
import { TeamPanel } from './team-panel';
import { PrivacyPanel } from './privacy-panel';
import type { AuditEntry, PrivacySummary } from '../privacy-actions';
import type { DocumentSettings } from '../document-actions';
import type { MessageSettings } from '../message-actions';
import type { PendingInvite, TeamMember } from '../team-actions';
import { MessagesPanel } from './messages-panel';
import type { AestheticRules } from '@/lib/packages';
import { PackageRulesPanel } from './package-rules-panel';
import { ClinicTypePanel } from './clinic-type-panel';
import { ClinicTemplatesPanel } from './clinic-templates-panel';
import type { ClinicTemplatesData } from '../clinic-template-actions';
import type { ResendSettings, ReviewSettings } from '../followup-actions';
import { ResendPanel } from './resend-panel';
import { ReviewPanel } from './review-panel';
import { WhatsAppTemplates } from '@/components/whatsapp-templates';
import type { TemplateRow } from '@/lib/whatsapp-templates';
import { createWhatsAppTemplate, syncWhatsAppTemplates } from '../message-actions';
import { DocumentsPanel } from './documents-panel';
import { LabelsPanel } from './labels-panel';
import { OnlineBookingPanel } from './online-booking-panel';
import { UnitsPanel } from './units-panel';
import { UserUnitsPanel } from './user-units-panel';
import type { UnitRow } from '../unit-actions';

interface Professional {
  id: string;
  name: string;
  specialty: string | null;
  registration: string | null;
  council: string | null;
  councilNumber: string | null;
  councilUf: string | null;
  color: string | null;
  commissionPercent: number | null;
  active: boolean;
  _count: { appointments: number };
}
interface Clinic {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  document: string | null;
  zipCode: string | null;
  street: string | null;
  addressNumber: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

interface Props {
  clinic: Clinic;
  professionals: Professional[];
  suggestedColor: string;
  businessHours: DayHours[];
  team: TeamMember[];
  units: UnitRow[];
  /** Regras da agenda e formas de recebimento (`Tenant.settings`). */
  rules: { agenda: AgendaRules; paymentMethods: string[] };
  invites: PendingInvite[];
  messages: MessageSettings;
  /** Orçamento e aniversário pela API oficial. Nulo enquanto não está liberado. */
  clinicTemplates: ClinicTemplatesData | null;
  /** Reenvio da confirmação. Nulo enquanto não está liberado. */
  resend: ResendSettings | null;
  /** Convite para avaliar no Google. Nulo enquanto não está liberado. */
  review: ReviewSettings | null;
  /** Modelos da API oficial (aba Modelos do WhatsApp). */
  templates: { templates: TemplateRow[]; connected: boolean };
  documents: DocumentSettings;
  privacy: PrivacySummary | null;
  audit: AuditEntry[];
  /** Renderizado no servidor e passado pronto: o cartão de cobrança busca dados
   *  do Asaas e não pode virar componente de cliente só para caber numa aba. */
  billing: React.ReactNode;
  /** "Acesso ao CRM" na aba Equipe, renderizado no servidor (lê a cobrança do CRM). */
  crmSeats?: React.ReactNode;
  whatsapp: { status: string; phoneNumber: string | null; official?: boolean };
  /** As três abas de administração. Quem não alcança não recebe nem os dados. */
  podeEquipe: boolean;
  podePlano: boolean;
  podePrivacidade: boolean;
  /** A clínica tem a agenda. Só com o CRM, sobram dados, aparência, equipe, plano e privacidade. */
  agenda?: boolean;
  /** Financeiro completo ligado nesta clínica, para quem pode configurar. */
  finance?: { advanced: boolean } | null;
  /** Paciente e agenda novos ligados nesta clínica (spec 2026-11-18). */
  patientAgenda?: boolean;
  /** Dono da clínica com a bandeira do tipo ligada: pode trocar Odontologia e Estética. */
  canChangeType?: boolean;
  /** Regras dos pacotes de sessões; nulo fora da clínica de estética. */
  packageRules?: AestheticRules | null;
}

const SO_CRM = ['clinica', 'tipo', 'aparencia', 'equipe', 'plano', 'privacidade'];

export function SettingsView({
  clinic,
  professionals,
  suggestedColor,
  businessHours,
  team,
  units,
  rules,
  invites,
  messages,
  clinicTemplates,
  resend,
  review,
  templates,
  documents,
  privacy,
  audit,
  billing,
  crmSeats,
  whatsapp,
  podeEquipe,
  podePlano,
  podePrivacidade,
  agenda = true,
  finance = null,
  patientAgenda = false,
  canChangeType = false,
  packageRules = null,
}: Props) {
  const unidadesAtivas = units.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));
  // Os grupos e as seções do menu lateral, na ordem do dia a dia da clínica.
  // Equipe, Plano e Privacidade só para quem alcança (e só esses recebem os dados).
  const todas: SettingsSection[] = [
    { id: 'clinica', group: 'Clínica', label: 'Dados da clínica', panel: <ClinicSection clinic={clinic} agenda={agenda} /> },
    ...(canChangeType ? [{ id: 'tipo', group: 'Clínica', label: 'Tipo de clínica', panel: <ClinicTypePanel agenda={agenda} /> }] : []),
    {
      id: 'unidades',
      group: 'Clínica',
      label: 'Unidades',
      badge: unidadesAtivas.length > 1 ? unidadesAtivas.length : undefined,
      panel: <UnitsPanel units={units} clinicHours={businessHours} />,
    },
    ...(review ? [{ id: 'avaliacao-google', group: 'Clínica', label: 'Avaliação no Google', panel: <ReviewPanel settings={review} /> }] : []),
    { id: 'aparencia', group: 'Clínica', label: 'Aparência', panel: <AppearanceSection /> },
    ...(podeEquipe
      ? [
          {
            id: 'equipe',
            group: 'Equipe',
            label: 'Usuários e acessos',
            badge: team.filter((m) => m.active).length,
            panel: (
              <>
                <TeamPanel team={team} invites={invites} agenda={agenda} />
                {unidadesAtivas.length > 1 && <UserUnitsPanel team={team} units={unidadesAtivas} />}
                {crmSeats}
              </>
            ),
          },
          // Profissionais é cadastro de quem atende — fica com quem cuida da equipe.
          {
            id: 'profissionais',
            group: 'Equipe',
            label: 'Profissionais',
            badge: professionals.filter((p) => p.active).length,
            panel: <ProfessionalsSection professionals={professionals} suggestedColor={suggestedColor} units={unidadesAtivas} />,
          },
        ]
      : []),
    {
      id: 'horarios',
      group: 'Agenda',
      label: 'Horário de funcionamento',
      aliases: ['atendimento'],
      panel: <BusinessHoursSection initialHours={businessHours} />,
    },
    { id: 'regras', group: 'Agenda', label: 'Regras da agenda', panel: <AgendaRulesPanel rules={rules.agenda} /> },
    { id: 'rotulos', group: 'Agenda', label: 'Rótulos', panel: <LabelsPanel /> },
    { id: 'online', group: 'Agenda', label: 'Agendamento online', panel: <OnlineBookingPanel /> },
    {
      id: 'procedimentos',
      group: 'Atendimento',
      label: 'Procedimentos e preços',
      panel: (
        <LinkCard
          title="Procedimentos e preços"
          description="Duração, valor, categoria e quais profissionais executam cada procedimento."
          href="/procedimentos"
          cta="Abrir procedimentos"
        />
      ),
    },
    ...(packageRules ? [{ id: 'pacotes', group: 'Atendimento', label: 'Pacotes de sessões', panel: <PackageRulesPanel rules={packageRules} /> }] : []),
    { id: 'documentos', group: 'Atendimento', label: 'Documentos', panel: <DocumentsPanel settings={documents} /> },
    ...(patientAgenda
      ? [
          { id: 'pac-campos', group: 'Pacientes', label: 'Campos do cadastro', panel: <PatientRulesPanel /> },
          { id: 'pac-adicionais', group: 'Pacientes', label: 'Informações adicionais', panel: <PatientCustomFieldsPanel /> },
          { id: 'pac-origens', group: 'Pacientes', label: 'Origens do paciente', panel: <PatientOriginsPanel /> },
          { id: 'pac-pastas', group: 'Pacientes', label: 'Padrão de pastas', panel: <FolderDefaultsPanel /> },
          { id: 'modelos-doc', group: 'Atendimento', label: 'Modelos de documento', panel: <DocumentTemplatesPanel /> },
          { id: 'questionarios', group: 'Atendimento', label: 'Questionários', panel: <QuestionnairesPanel /> },
          { id: 'escalas', group: 'Agenda', label: 'Escalas', panel: <SchedulesPanel /> },
          { id: 'tipos-atendimento', group: 'Agenda', label: 'Tipos de atendimento', panel: <CareTypesPanel /> },
          { id: 'salas', group: 'Agenda', label: 'Salas e equipamentos', panel: <ResourcesPanel /> },
          { id: 'feriados', group: 'Agenda', label: 'Feriados', panel: <HolidaysPanel /> },
          { id: 'motivos-cancelamento', group: 'Agenda', label: 'Motivos de cancelamento', panel: <CancelReasonsPanel /> },
        ]
      : []),
    { id: 'pagamentos', group: 'Financeiro', label: finance ? 'Formas (financeiro antigo)' : 'Formas de recebimento', panel: <PaymentMethodsPanel methods={rules.paymentMethods} /> },
    // Financeiro completo: só com a bandeira da clínica ligada e para quem configura.
    ...(finance
      ? [
          { id: 'fin-contas', group: 'Financeiro', label: 'Contas', panel: <FinanceAccountsPanel units={unidadesAtivas} /> },
          { id: 'fin-categorias', group: 'Financeiro', label: 'Categorias', panel: <FinanceCategoriesPanel /> },
          { id: 'fin-centros', group: 'Financeiro', label: 'Centros de custo', panel: <CostCentersPanel advanced={finance.advanced} /> },
          { id: 'fin-formas', group: 'Financeiro', label: 'Formas de recebimento e pagamento', panel: <FinanceMethodsPanel /> },
          { id: 'fin-contatos', group: 'Financeiro', label: 'Clientes e fornecedores', panel: <FinanceContactsPanel /> },
          { id: 'fin-regras', group: 'Financeiro', label: 'Regras do financeiro', panel: <FinanceRulesPanel /> },
          { id: 'fin-comissoes', group: 'Financeiro', label: 'Comissões e repasses', panel: <FinanceCommissionPanel /> },
          { id: 'fin-regua', group: 'Financeiro', label: 'Régua de cobrança', panel: <FinanceCollectionPanel /> },
          { id: 'fin-permissoes', group: 'Financeiro', label: 'Permissões financeiras', panel: <FinancePermissionsPanel /> },
        ]
      : []),
    {
      id: 'comunicacao',
      group: 'Comunicação',
      label: 'WhatsApp e mensagens',
      panel: <CommunicationPanel whatsapp={whatsapp} messages={messages} clinicTemplates={clinicTemplates} resend={resend} />,
    },
    {
      id: 'modelos',
      group: 'Comunicação',
      label: 'Modelos do WhatsApp',
      aliases: ['modelos-whatsapp'],
      badge: templates.templates.filter((t) => t.status === 'PENDING').length || undefined,
      panel: (
        <WhatsAppTemplates
          templates={templates.templates}
          connected={templates.connected}
          connectHref="/whatsapp"
          agendaHref="#comunicacao"
          onSync={syncWhatsAppTemplates}
          onCreate={createWhatsAppTemplate}
        />
      ),
    },
    ...(podePlano ? [{ id: 'plano', group: 'Conta', label: 'Plano e cobrança', panel: billing }] : []),
    ...(podePrivacidade && privacy
      ? [{ id: 'privacidade', group: 'Conta', label: 'Privacidade e LGPD', panel: <PrivacyPanel summary={privacy} audit={audit} /> }]
      : []),
  ];
  const sections = agenda ? todas : todas.filter((s) => SO_CRM.includes(s.id));

  return (
    <div className="mx-auto max-w-6xl p-6 lg:p-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Configurações</h1>
        <p className="mt-1 text-sm text-muted-foreground">Tudo o que a clínica ajusta no sistema, organizado por assunto.</p>
      </header>

      <SettingsLayout sections={sections} />
    </div>
  );
}

/** Aponta para uma tela que já existe, em vez de duplicá-la dentro da aba. */
function LinkCard({
  title,
  description,
  href,
  cta,
}: {
  title: string;
  description: string;
  href: string;
  cta: string;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
      <Link
        href={href}
        className="mt-3 inline-flex rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {cta}
      </Link>
    </section>
  );
}

const STATUS_WHATSAPP: Record<string, { texto: string; tom: string }> = {
  CONNECTED: { texto: 'Conectado', tom: 'text-success' },
  CONNECTING: { texto: 'Conectando…', tom: 'text-muted-foreground' },
  DISCONNECTED: { texto: 'Desconectado', tom: 'text-destructive' },
  ERROR: { texto: 'Com erro', tom: 'text-destructive' },
};

function CommunicationPanel({
  whatsapp,
  messages,
  clinicTemplates,
  resend,
}: {
  whatsapp: { status: string; phoneNumber: string | null; official?: boolean };
  messages: MessageSettings;
  clinicTemplates: ClinicTemplatesData | null;
  resend: ResendSettings | null;
}) {
  const s = STATUS_WHATSAPP[whatsapp.status] ?? {
    texto: 'Não configurado',
    tom: 'text-muted-foreground',
  };
  const conectado = whatsapp.status === 'CONNECTED';

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="whats-heading"
        className="rounded-xl border border-border bg-surface shadow-card"
      >
        <div className="border-b border-border px-5 py-4">
          <h2 id="whats-heading" className="text-base font-semibold">
            WhatsApp da clínica
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Por onde saem confirmações, lembretes e campanhas.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm">
            Situação: <span className={`font-medium ${s.tom}`}>{s.texto}</span>
            {whatsapp.phoneNumber && (
              <span className="ml-2 tabular-nums text-muted-foreground">
                · {whatsapp.phoneNumber}
              </span>
            )}
            {whatsapp.official && <span className="ml-2 text-muted-foreground">· API oficial da Meta</span>}
          </p>
          <Link
            href="/whatsapp"
            className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {conectado ? 'Gerenciar conexão' : 'Conectar WhatsApp'}
          </Link>
        </div>
        {!conectado && (
          <p
            role="status"
            className="mx-5 mb-5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            Sem conexão, nenhuma confirmação nem lembrete sai, e o paciente não é avisado disso.
          </p>
        )}
      </section>

      <MessagesPanel settings={messages} birthdayElsewhere={clinicTemplates !== null} />

      {resend && <ResendPanel settings={resend} />}

      {clinicTemplates && <ClinicTemplatesPanel data={clinicTemplates} />}

      <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
        <h2 className="text-base font-semibold">Campanhas</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Vão só para quem autorizou receber promoções na ficha. A Meta aprova o texto antes do envio.
        </p>
        <Link
          href="/campanhas"
          className="mt-3 inline-flex rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Abrir campanhas
        </Link>
      </section>
    </div>
  );
}

function AppearanceSection() {
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('system');

  useEffect(() => {
    try {
      const t = localStorage.getItem('theme');
      setTheme(t === 'dark' ? 'dark' : t === 'light' ? 'light' : 'system');
    } catch {
      /* ignore */
    }
  }, []);

  function apply(t: 'light' | 'dark' | 'system') {
    setTheme(t);
    try {
      if (t === 'system') {
        localStorage.removeItem('theme');
        const sys = window.matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.classList.toggle('dark', sys);
      } else {
        localStorage.setItem('theme', t);
        document.documentElement.classList.toggle('dark', t === 'dark');
      }
    } catch {
      /* ignore */
    }
  }

  const options = [
    { v: 'light', l: 'Claro' },
    { v: 'dark', l: 'Escuro' },
    { v: 'system', l: 'Sistema' },
  ] as const;

  return (
    <section aria-labelledby="appearance-heading" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="appearance-heading" className="text-base font-semibold">Aparência</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Escolha o tema da interface.</p>
      </div>
      <div className="p-5">
        <div role="radiogroup" aria-label="Tema da interface" className="inline-flex rounded-lg border border-border p-1">
          {options.map((o) => (
            <button
              key={o.v}
              type="button"
              role="radio"
              aria-checked={theme === o.v}
              onClick={() => apply(o.v)}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                theme === o.v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const DAY_LABELS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday-first display

function BusinessHoursSection({ initialHours }: { initialHours: DayHours[] }) {
  const [hours, setHours] = useState(initialHours);
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);

  function update(i: number, patch: Partial<DayHours>) {
    setHours((prev) => prev.map((h, idx) => (idx === i ? { ...h, ...patch } : h)));
  }

  function save() {
    startTransition(async () => {
      await updateBusinessHours(hours);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    });
  }

  return (
    <section aria-labelledby="hours-heading" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="hours-heading" className="text-base font-semibold">Horário de funcionamento</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Dias e horas em que a clínica atende.</p>
      </div>
      <div className="divide-y divide-border">
        {DAY_ORDER.map((i) => {
          const h = hours[i];
          return (
            <div key={i} className="flex items-center gap-3 px-5 py-3">
              <label className="flex w-32 cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={h.open}
                  onChange={(e) => update(i, { open: e.target.checked })}
                  className="h-4 w-4 rounded accent-primary"
                  aria-label={`${DAY_LABELS[i]}, aberto`}
                />
                <span className="text-sm font-medium">{DAY_LABELS[i]}</span>
              </label>
              {h.open ? (
                <div className="flex items-center gap-2 text-sm">
                  <input type="time" value={h.start} onChange={(e) => update(i, { start: e.target.value })} aria-label={`${DAY_LABELS[i]}, abertura`} className="rounded-md border border-border bg-background px-2 py-1.5 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                  <span className="text-muted-foreground">às</span>
                  <input type="time" value={h.end} onChange={(e) => update(i, { end: e.target.value })} aria-label={`${DAY_LABELS[i]}, fechamento`} className="rounded-md border border-border bg-background px-2 py-1.5 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">Fechado</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-3 border-t border-border px-5 py-4">
        <button
          type="button"
          onClick={save}
          disabled={isPending}
          className="btn-primary btn-md"
        >
          {isPending ? 'Salvando...' : 'Salvar horários'}
        </button>
        <span aria-live="polite" className="text-sm text-success">{saved && '✓ Salvo'}</span>
      </div>
    </section>
  );
}

// ─── Clinic data ─────────────────────────────────────────────────────────────

function ClinicSection({ clinic, agenda }: { clinic: Clinic; agenda: boolean }) {
  const [state, formAction, pending] = useActionState<ClinicFormState | null, FormData>(
    updateClinic,
    null,
  );
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (state?.success) {
      setSaved(true);
      const t = setTimeout(() => setSaved(false), 2500);
      return () => clearTimeout(t);
    }
  }, [state]);

  const errors = state && !state.success ? state.errors : {};
  const err = (k: string) => errors[k]?.[0];
  const inputCls =
    'h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

  return (
    <section aria-labelledby="clinic-heading" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="border-b border-border px-5 py-4">
        <h2 id="clinic-heading" className="text-base font-semibold">Dados da clínica</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {agenda ? 'Aparecem nos orçamentos, contratos, recibos e mensagens.' : 'Aparecem nas mensagens e na cobrança do plano.'}
        </p>
      </div>
      <form action={formAction} className="space-y-4 p-5">
        <div className="space-y-1.5">
          <label htmlFor="clinic-name" className="text-sm font-medium">
            Nome <span className="text-destructive">*</span>
          </label>
          <input id="clinic-name" name="name" defaultValue={clinic.name} required className={inputCls} aria-invalid={!!err('name')} />
          {err('name') && <p className="text-xs text-destructive">{err('name')}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="clinic-phone" className="text-sm font-medium">Telefone</label>
            <input id="clinic-phone" name="phone" defaultValue={clinic.phone ?? ''} placeholder="(11) 99999-9999" className={inputCls} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="clinic-email" className="text-sm font-medium">E-mail</label>
            <input id="clinic-email" name="email" type="email" defaultValue={clinic.email ?? ''} placeholder="contato@clinica.com" className={inputCls} aria-invalid={!!err('email')} />
            {err('email') && <p className="text-xs text-destructive">{err('email')}</p>}
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="clinic-doc" className="block text-sm font-medium">CNPJ ou CPF</label>
          <input
            id="clinic-doc"
            name="document"
            defaultValue={clinic.document ?? ''}
            placeholder="00.000.000/0000-00"
            inputMode="numeric"
            aria-invalid={!!err('document')}
            aria-describedby="clinic-doc-help"
            className={`${inputCls} sm:max-w-xs`}
          />
          <p id="clinic-doc-help" className="text-xs text-muted-foreground">
            {agenda
              ? 'Sai no contrato e no recibo. É o que o paciente usa para deduzir a despesa no Imposto de Renda.'
              : 'Vai na nota fiscal e no boleto ou PIX do plano.'}
          </p>
          {err('document') && <p className="text-xs text-destructive">{err('document')}</p>}
        </div>

        {/* Endereço. Estava faltando e não era detalhe: é o campo que o PDF do
            orçamento imprime, e nenhuma das clínicas tinha como preencher. */}
        <fieldset className="space-y-4 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">Endereço</legend>
          <p className="text-xs text-muted-foreground">
            {agenda ? 'Sai impresso no orçamento que o paciente recebe.' : 'Vai na nota fiscal do plano.'}
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="clinic-cep" className="text-sm font-medium">CEP</label>
              <input id="clinic-cep" name="zipCode" defaultValue={clinic.zipCode ?? ''} placeholder="00000-000" inputMode="numeric" className={inputCls} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="clinic-street" className="text-sm font-medium">Rua</label>
              <input id="clinic-street" name="street" defaultValue={clinic.street ?? ''} className={inputCls} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="clinic-number" className="text-sm font-medium">Número</label>
              <input id="clinic-number" name="addressNumber" defaultValue={clinic.addressNumber ?? ''} className={inputCls} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="clinic-complement" className="text-sm font-medium">Complemento</label>
              <input id="clinic-complement" name="complement" defaultValue={clinic.complement ?? ''} placeholder="Sala 12" className={inputCls} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="clinic-neighborhood" className="text-sm font-medium">Bairro</label>
              <input id="clinic-neighborhood" name="neighborhood" defaultValue={clinic.neighborhood ?? ''} className={inputCls} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="clinic-city" className="text-sm font-medium">Cidade</label>
              <input id="clinic-city" name="city" defaultValue={clinic.city ?? ''} className={inputCls} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="clinic-state" className="text-sm font-medium">UF</label>
              <input id="clinic-state" name="state" defaultValue={clinic.state ?? ''} maxLength={2} placeholder="SP" className={`${inputCls} uppercase`} />
            </div>
          </div>
        </fieldset>

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={pending}
            className="btn-primary btn-md"
          >
            {pending ? 'Salvando...' : 'Salvar alterações'}
          </button>
          <span aria-live="polite" className="text-sm text-success">
            {saved && '✓ Salvo'}
          </span>
        </div>
      </form>
    </section>
  );
}

// ─── Professionals ───────────────────────────────────────────────────────────

function ProfessionalsSection({
  professionals,
  suggestedColor,
  units,
}: {
  professionals: Professional[];
  suggestedColor: string;
  units: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProfessionalModalData | null>(null);
  const [scheduleFor, setScheduleFor] = useState<{ id: string; name: string } | null>(null);

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }
  function openEdit(p: Professional) {
    setEditing({ id: p.id, name: p.name, specialty: p.specialty, registration: p.registration, council: p.council, councilNumber: p.councilNumber, councilUf: p.councilUf, color: p.color, commissionPercent: p.commissionPercent });
    setModalOpen(true);
  }

  return (
    <section aria-labelledby="prof-heading" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 id="prof-heading" className="text-base font-semibold">Profissionais</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">A equipe que aparece na agenda.</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary btn-md shrink-0"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="M12 5v14" /></svg>
          Adicionar profissional
        </button>
      </div>

      {professionals.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
          </div>
          <p className="text-sm font-medium">Nenhum profissional ainda</p>
          <p className="mt-1 max-w-xs text-sm text-muted-foreground">
            Adicione os profissionais da clínica para começar a agendar.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="M12 5v14" /></svg>
            Adicionar primeiro profissional
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {professionals.map((p) => (
            <ProfessionalRow
              key={p.id}
              professional={p}
              onEdit={() => openEdit(p)}
              onSchedule={() => setScheduleFor({ id: p.id, name: p.name })}
              onChanged={() => router.refresh()}
            />
          ))}
        </ul>
      )}

      <ProfessionalModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={() => {
          setModalOpen(false);
          router.refresh();
        }}
        professional={editing}
        defaultColor={editing?.color ?? suggestedColor}
      />

      <ScheduleModal
        open={!!scheduleFor}
        professionalId={scheduleFor?.id ?? null}
        professionalName={scheduleFor?.name ?? ''}
        units={units}
        onClose={() => setScheduleFor(null)}
        onSaved={() => {
          setScheduleFor(null);
          router.refresh();
        }}
      />
    </section>
  );
}

function ProfessionalRow({
  professional,
  onEdit,
  onSchedule,
  onChanged,
}: {
  professional: Professional;
  onEdit: () => void;
  onSchedule: () => void;
  onChanged: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    startTransition(async () => {
      await toggleProfessionalActive(professional.id);
      onChanged();
    });
  }

  function remove() {
    startTransition(async () => {
      const res = await deleteProfessional(professional.id);
      if (!res.ok) {
        setError(res.message ?? 'Não foi possível excluir.');
        setConfirmDelete(false);
        return;
      }
      onChanged();
    });
  }

  return (
    <li className="flex items-center gap-3 px-5 py-3.5">
      <span
        className="h-8 w-8 shrink-0 rounded-full ring-1 ring-inset ring-black/5"
        style={{ backgroundColor: professional.color ?? '#94a3b8' }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className={`truncate font-medium ${professional.active ? '' : 'text-muted-foreground'}`}>
            {professional.name}
          </p>
          {!professional.active && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              Inativo
            </span>
          )}
        </div>
        <p className="truncate text-sm text-muted-foreground">
          {professional.specialty || 'Sem especialidade'}
          {professional.registration && ` · ${professional.registration}`}
          {professional._count.appointments > 0 && ` · ${professional._count.appointments} agendamento${professional._count.appointments !== 1 ? 's' : ''}`}
        </p>
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>

      {confirmDelete ? (
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-sm text-muted-foreground">Excluir?</span>
          <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Não</button>
          <button type="button" disabled={isPending} onClick={remove} className="rounded-md bg-destructive px-2.5 py-1 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Sim</button>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onSchedule}
            aria-label={`Horários de ${professional.name}`}
            title="Horário de atendimento"
            className="rounded-md p-2 text-muted-foreground hover:bg-surface-alt hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
          </button>
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Editar ${professional.name}`}
            className="rounded-md p-2 text-muted-foreground hover:bg-surface-alt hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={toggle}
            aria-label={professional.active ? `Desativar ${professional.name}` : `Ativar ${professional.name}`}
            className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-surface-alt hover:text-foreground transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {professional.active ? 'Desativar' : 'Ativar'}
          </button>
          <button
            type="button"
            onClick={() => { setError(null); setConfirmDelete(true); }}
            aria-label={`Excluir ${professional.name}`}
            className="rounded-md p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14H6L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4h6v2" /></svg>
          </button>
        </div>
      )}
    </li>
  );
}
