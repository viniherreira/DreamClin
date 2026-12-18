import { prisma, Prisma, decrypt, type AppointmentStatus } from '@clinicaiq/db';
import { appointmentSnapshot, auditAppointment } from './appointment-audit-server';
import {
  CloudApiError,
  getWhatsAppProvider,
  MockWhatsAppProvider,
  WHATSAPP_TEMPLATES,
  CONFIRMATION_BUTTONS,
  buildAppointmentCreatedBody,
  buildAppointmentConfirmationBody,
  buildQuoteSentBody,
  firstName,
  renderAppointmentTemplate,
  appointmentTemplateParams,
  quoteTemplateParams,
  type SendMessageParams,
  type SendMessageResult,
  type AppointmentMessageData,
  type WhatsAppProvider,
} from '@clinicaiq/whatsapp';
import { format, parseISO } from 'date-fns';
import { wallClockTime, wallDateBR } from './tz';
import { ptBR } from 'date-fns/locale';
import { normalizeBrazilPhone } from './phone';
import { readOnlineBooking } from './availability';
import { siteUrl } from './company';
import { activeCloudAccount, cloudClient, type CloudAccount } from './cloud-account';
import { agendaParams, fillMetaBody, withButtonPrompt, type AgendaPurpose } from './agenda-templates';
import { approvedAgendaTemplate } from './agenda-templates-sync';
import { clinicParams, type ClinicKey, type ClinicPurpose } from './clinic-templates';
import { approvedClinicTemplate } from './clinic-templates-sync';
import { clinicTemplatesEnabled } from './feature-flags';
import { statusesBefore } from './message-status';

// ─── Helpers ───────────────────────────────────────────────────────────────────

function getMasterKey(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error('ENCRYPTION_MASTER_KEY not set');
  return key;
}

function safeDecrypt(ciphertext: string | null | undefined, tenantId: string): string | null {
  if (!ciphertext) return null;
  try {
    return decrypt(ciphertext, getMasterKey(), tenantId);
  } catch {
    return null;
  }
}

export { normalizeBrazilPhone };

const appUrl = siteUrl;

/** Meta only accepts business-initiated messages via pre-approved templates.
 *  While templates aren't approved yet (or when testing inside a 24h session
 *  window), keep this off to send the formatted body as plain text instead. */
function templatesEnabled(): boolean {
  return process.env.WHATSAPP_USE_TEMPLATES === 'true';
}

function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

/** Turns internal send-failure codes into something the clinic can act on. */
function friendlyError(code: string): string {
  const map: Record<string, string> = {
    'numero-sem-whatsapp':
      'WhatsApp não encontrado neste número. Confira o cadastro (DDD + 9 dígitos, ex: 11 99999-9999)',
    'patient-without-phone': 'Paciente sem telefone cadastrado',
    'not-configured': 'Não enviada: o WhatsApp da clínica ainda não está conectado. Conecte o número na tela WhatsApp',
    'birthday-unavailable': 'Não enviada: o texto de aniversário ainda não foi aprovado pela Meta',
    'quote-unavailable':
      'Não enviado pelo WhatsApp: o texto do orçamento ainda não foi aprovado pela Meta. Mande o link pela conversa do paciente',
    'patient-opted-out': 'Não enviada: o paciente não quer receber esse tipo de mensagem',
    'patient-deleted': 'Paciente excluído',
    'send-failed': 'O envio falhou. Tente de novo',
    'automation-disabled': 'Envio desligado nas configurações',
    'invalid-number': 'Número de telefone inválido',
    'empty-body': 'Mensagem vazia',
    'template-pending':
      'Aguardando a Meta aprovar o texto desta mensagem. Acompanhe em Configurações › Comunicação',
  };
  return map[code] ?? code;
}

// ─── Provider routing ────────────────────────────────────────────────────────

export type WhatsAppAutomation = 'onCreate' | 'reminder' | 'birthday';

/**
 * Quem manda quando a clínica não tem a API oficial ligada: o número geral do
 * ambiente (Meta) ou, no desenvolvimento, o simulador. A API oficial de cada
 * clínica é tratada antes, em `prepareAppointmentMessage`.
 *
 * `skip` quando a clínica desligou essa mensagem ou não há por onde mandar.
 */
type ProviderOutcome =
  | { kind: 'send'; provider: WhatsAppProvider }
  | { kind: 'skip'; error: string };

/** A clínica deixou esta mensagem ligada? (Configurações › Comunicação) */
async function automationEnabled(tenantId: string, automation: WhatsAppAutomation): Promise<boolean> {
  const s = await prisma.whatsAppSession.findUnique({
    where: { tenantId },
    select: { notifyOnCreate: true, notifyReminder: true, notifyBirthday: true },
  });
  return automation === 'onCreate'
    ? (s?.notifyOnCreate ?? true)
    : automation === 'reminder'
      ? (s?.notifyReminder ?? true)
      : (s?.notifyBirthday ?? false);
}

/** O envio geral do ambiente nunca é o simulador em produção. */
function envProviderReady(provider: WhatsAppProvider): boolean {
  return !(provider instanceof MockWhatsAppProvider && process.env.NODE_ENV === 'production');
}

async function resolveProvider(tenantId: string, automation: WhatsAppAutomation): Promise<ProviderOutcome> {
  if (!(await automationEnabled(tenantId, automation))) return { kind: 'skip', error: 'automation-disabled' };
  const provider = getWhatsAppProvider();
  // Em produção o simulador nunca entra: ele "envia" sem mandar nada, e a
  // clínica acharia que o paciente foi avisado. Melhor dizer que não saiu.
  if (!envProviderReady(provider)) return { kind: 'skip', error: 'not-configured' };
  return { kind: 'send', provider };
}

// ─── Health ──────────────────────────────────────────────────────────────────

export interface WhatsAppHealth {
  /** A clínica tem a API oficial ligada. */
  paired: boolean;
  /** Safe to send right now. */
  connected: boolean;
  /** Short, actionable sentence when something is wrong. */
  problem: string | null;
  /** Onde resolver, quando não é a tela do WhatsApp (ex.: o passo a passo do pagamento na Meta). */
  help?: { href: string; label: string };
}

/** Como o erro 131042 da Meta fica gravado na mensagem (`CLOUD_ERRORS`, em `@clinicaiq/whatsapp`). */
const SEM_PAGAMENTO = 'forma de pagamento';

/**
 * Por quanto tempo depois de a pessoa escrever um aviso ainda pode sair de
 * graça: 24 horas em geral, 72 quando ela veio de um anúncio. Vale a maior.
 */
const JANELA_GRATIS_MS = 72 * 3_600_000;

/**
 * Quantos avisos a Meta recusou nos últimos 7 dias por falta de forma de
 * pagamento, ou 0 quando o problema já passou.
 *
 * A conta parece certa e quase nada chega. "Quase" porque o aviso para quem
 * escreveu há pouco sai de graça e é entregue mesmo sem cartão: ele não prova
 * nada. O problema só passou quando chegou um aviso mais novo que a Meta cobra,
 * para alguém que não tinha escrito.
 */
async function semPagamento(tenantId: string): Promise<number> {
  const recusas = await prisma.whatsAppMessage.aggregate({
    where: { tenantId, direction: 'OUTBOUND', status: 'FAILED', errorMessage: { contains: SEM_PAGAMENTO }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
    _count: { _all: true },
    _max: { createdAt: true },
  });
  const ultima = recusas._max.createdAt;
  if (!ultima) return 0;

  const entregues = await prisma.whatsAppMessage.findMany({
    where: { tenantId, direction: 'OUTBOUND', templateName: { not: null }, status: { in: ['DELIVERED', 'READ'] }, createdAt: { gt: ultima } },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { patientId: true, createdAt: true },
  });
  for (const aviso of entregues) {
    const desde = { gte: new Date(aviso.createdAt.getTime() - JANELA_GRATIS_MS), lte: aviso.createdAt };
    const [conversa, resposta] = await Promise.all([
      prisma.chatMessage.findFirst({
        where: { tenantId, direction: 'INBOUND', at: desde, conversation: { tenantId, patientId: aviso.patientId } },
        select: { id: true },
      }),
      prisma.whatsAppMessage.findFirst({
        where: { tenantId, patientId: aviso.patientId, direction: 'INBOUND', createdAt: desde },
        select: { id: true },
      }),
    ]);
    if (!conversa && !resposta) return 0;
  }
  return recusas._count._all;
}

/** Se o WhatsApp da clínica consegue mandar agora (para a agenda avisar). */
export async function getWhatsAppHealth(tenantId: string): Promise<WhatsAppHealth> {
  const oficial = await prisma.whatsAppCloudAccount.findUnique({
    where: { tenantId },
    select: { active: true, status: true, lastError: true },
  });
  if (oficial?.active) {
    if (oficial.status === 'CONNECTED') {
      const recusados = await semPagamento(tenantId);
      if (recusados) {
        return {
          paired: true,
          connected: true,
          problem: `Os lembretes e as confirmações não estão saindo (${recusados === 1 ? '1 aviso recusado' : `${recusados} avisos recusados`} nos últimos 7 dias): falta cadastrar a forma de pagamento na conta do WhatsApp da clínica, na Meta.`,
          help: { href: '/ajuda/conectar-whatsapp', label: 'Ver como resolver' },
        };
      }
      return { paired: true, connected: true, problem: null };
    }
    return {
      paired: true,
      connected: false,
      problem: `A conexão com o WhatsApp oficial parou${oficial.lastError ? ` (${oficial.lastError})` : ''}. As confirmações estão pausadas.`,
    };
  }

  // Sem a API oficial. Se o envio geral também não manda nada de verdade (o
  // simulador, em produção), a clínica precisa saber.
  return {
    paired: false,
    connected: false,
    problem: envProviderReady(getWhatsAppProvider())
      ? null
      : 'O WhatsApp da clínica ainda não está conectado, então as confirmações não estão saindo. Conecte o número na tela WhatsApp.',
  };
}

interface OutboxEntry {
  tenantId: string;
  patientId: string;
  appointmentId?: string;
  quoteId?: string;
  templateName: string;
  content: string;
  /** Lembrete da agenda: quantos dias antes da consulta. */
  reminderDays?: number;
  /** Reenvio da confirmação: 1, 2 ou 3. */
  resendStep?: number;
}

/**
 * Logs a message that was never attempted, so the clinic can see *why* in the
 * history instead of wondering why a patient got nothing. Deliberately silent
 * for `automation-disabled` — that's the clinic's own setting, not a fault.
 */
async function recordSkip(error: string, entry: OutboxEntry): Promise<void> {
  if (error === 'automation-disabled') return;
  await prisma.whatsAppMessage
    .create({
      data: {
        tenantId: entry.tenantId,
        patientId: entry.patientId,
        appointmentId: entry.appointmentId ?? null,
        quoteId: entry.quoteId ?? null,
        direction: 'OUTBOUND',
        templateName: entry.templateName,
        content: entry.content,
        reminderDays: entry.reminderDays ?? null,
        resendStep: entry.resendStep ?? null,
        status: 'FAILED',
        errorMessage: friendlyError(error),
      },
    })
    .catch(() => undefined);
}

/**
 * Opens an outbox row before anything is attempted.
 *
 * Written first on purpose. The send runs inside `after()`, where a timeout or a
 * function killed mid-flight used to leave no trace at all — the patient got
 * nothing and the clinic had nothing on screen to tell them so. With the row
 * already in place, the worst case is a retry instead of a silent loss.
 */
async function openOutboxRow(entry: OutboxEntry): Promise<string | null> {
  const row = await prisma.whatsAppMessage
    .create({
      data: {
        tenantId: entry.tenantId,
        patientId: entry.patientId,
        appointmentId: entry.appointmentId ?? null,
        quoteId: entry.quoteId ?? null,
        direction: 'OUTBOUND',
        templateName: entry.templateName,
        content: entry.content,
        reminderDays: entry.reminderDays ?? null,
        resendStep: entry.resendStep ?? null,
        status: 'PENDING',
        attempts: 1,
        lastAttemptAt: new Date(),
      },
      select: { id: true },
    })
    .catch(() => null);
  return row?.id ?? null;
}

/**
 * Records how the attempt went. Meta answers about acceptance synchronously, so
 * SENT is honest; delivery and read come later through the webhook. There is no
 * retry queue for these messages: a failure is final and says why.
 *
 * Guarded by `externalId: null` so a status the webhook already wrote is never
 * overwritten.
 */
async function closeAttempt(messageId: string, result: SendMessageResult): Promise<void> {
  await prisma.whatsAppMessage
    .updateMany({
      where: { id: messageId, externalId: null },
      data: result.success
        ? { status: 'SENT', externalId: result.messageId ?? null, sentAt: new Date(), errorMessage: null }
        : { status: 'FAILED', errorMessage: friendlyError(result.error ?? 'send-failed') },
    })
    .catch(() => undefined);
}

// ─── Outbound: appointments ──────────────────────────────────────────────────

/** A send that has been recorded and is ready to hand to its provider. */
export interface PreparedSend {
  rowId: string;
  provider: WhatsAppProvider;
  params: SendMessageParams;
}

/**
 * Either something left to send, or an outcome already settled — the automation
 * is off, the patient has no phone, the row was queued for the outbox.
 */
export type Preparation =
  | { kind: 'send'; send: PreparedSend }
  | { kind: 'done'; result: SendMessageResult };

/**
 * Records the "created" or "reminder" message and works out how to send it,
 * without sending anything yet.
 *
 * Split from the send so a caller can do this part *synchronously*, while it
 * still controls the request. `after()` is an optimisation, not a guarantee: if
 * the platform never runs the callback, the booking prepared here still left a
 * row in the history. Prepared inside `after()`, it left no trace at all.
 */
export async function prepareAppointmentMessage(
  appointmentId: string,
  kind: 'created' | 'reminder',
  opts: { reminderDays?: number; resendStep?: number } = {},
): Promise<Preparation> {
  const appt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      tenantId: true,
      startTime: true,
      patient: { select: { id: true, name: true, phoneEncrypted: true, deletedAt: true } },
      professional: { select: { name: true } },
      procedure: { select: { name: true } },
      tenant: { select: { name: true } },
      unit: { select: { name: true } },
    },
  });
  if (!appt) return { kind: 'done', result: { success: false, error: 'appointment-not-found' } };
  // Paciente excluído não recebe mensagem da agenda.
  if (appt.patient.deletedAt) return { kind: 'done', result: { success: false, error: 'patient-deleted' } };
  // Com mais de uma unidade, o paciente precisa saber qual: "Clínica Sorriso – Centro".
  const unidades = appt.unit ? await prisma.clinicUnit.count({ where: { tenantId: appt.tenantId, active: true } }) : 0;
  const clinicName =
    appt.unit && unidades > 1 && appt.unit.name !== appt.tenant.name ? `${appt.tenant.name} (${appt.unit.name})` : appt.tenant.name;

  const phone = safeDecrypt(appt.patient.phoneEncrypted, appt.tenantId);
  if (!phone) return { kind: 'done', result: { success: false, error: 'patient-without-phone' } };

  const data: AppointmentMessageData = {
    patientName: appt.patient.name,
    clinicName,
    professionalName: appt.professional.name,
    procedureName: appt.procedure?.name ?? null,
    // Hora de parede gravada em UTC (lib/tz.ts): lida pelas partes UTC, e não pelo fuso do servidor.
    dateLabel: format(parseISO(appt.startTime.toISOString().slice(0, 10)), "EEEE, dd/MM", { locale: ptBR }),
    timeLabel: wallClockTime(appt.startTime),
  };

  const isReminder = kind === 'reminder';
  const reminderDays = isReminder ? opts.reminderDays : undefined;
  const resendStep = isReminder ? opts.resendStep : undefined;
  const templateName = isReminder
    ? WHATSAPP_TEMPLATES.appointmentConfirmation
    : WHATSAPP_TEMPLATES.appointmentCreated;

  // Texto escolhido pela clínica, quando houver. O padrão continua valendo para
  // quem nunca editou — e é o que aparece pré-preenchido na tela, para editar
  // ser mudar uma frase e não escrever do zero.
  const escolhido = await prisma.whatsAppSession.findUnique({
    where: { tenantId: appt.tenantId },
    select: { createdMessage: true, reminderMessage: true },
  });
  const salvo = (isReminder ? escolhido?.reminderMessage : escolhido?.createdMessage)?.trim();
  const personalizado = salvo ? withButtonPrompt(salvo) : undefined;

  const body = personalizado
    ? renderAppointmentTemplate(personalizado, data)
    : isReminder
      ? buildAppointmentConfirmationBody(data)
      : buildAppointmentCreatedBody(data);

  const automation = isReminder ? 'reminder' : 'onCreate';
  // A API oficial da clínica ganha de tudo: sai pelo número dela, com o modelo aprovado.
  const cloud = await activeCloudAccount(appt.tenantId);
  if (cloud) {
    if (!(await automationEnabled(appt.tenantId, automation))) {
      return { kind: 'done', result: { success: false, error: 'automation-disabled' } };
    }
    return prepareCloudAppointment(cloud, {
      tenantId: appt.tenantId,
      patientId: appt.patient.id,
      appointmentId: appt.id,
      templateName,
      reminderDays,
      resendStep,
      purpose: isReminder ? 'APPOINTMENT_REMINDER' : 'APPOINTMENT_CREATED',
      to: normalizeBrazilPhone(phone),
      data,
      fallbackBody: body,
    });
  }

  const outcome = await resolveProvider(appt.tenantId, automation);
  if (outcome.kind === 'skip') {
    await recordSkip(outcome.error, {
      tenantId: appt.tenantId,
      patientId: appt.patient.id,
      appointmentId: appt.id,
      templateName,
      reminderDays,
      resendStep,
      content: body,
    });
    return { kind: 'done', result: { success: false, error: outcome.error } };
  }

  // The row exists before the send does — see openOutboxRow.
  const rowId = await openOutboxRow({
    tenantId: appt.tenantId,
    patientId: appt.patient.id,
    appointmentId: appt.id,
    templateName,
    reminderDays,
    resendStep,
    content: body,
  });
  if (!rowId) return { kind: 'done', result: { success: false, error: 'outbox-write-failed' } };

  return {
    kind: 'send',
    send: {
      rowId,
      provider: outcome.provider,
      params: {
        to: normalizeBrazilPhone(phone),
        body,
        ref: rowId,
        // With approved templates: the structured template + its {{1}}..{{5}}
        // params (business-initiated, no 24h window). The webhook still
        // understands a typed "1"/"2"/"confirmar" either way.
        ...(templatesEnabled()
          ? { templateName, templateParams: appointmentTemplateParams(data) }
          : { buttons: CONFIRMATION_BUTTONS.map((b) => ({ ...b })) }),
      },
    },
  };
}

/**
 * O aviso da agenda pela API oficial: o modelo aprovado mais novo do aviso, com
 * as variáveis na ordem dele e os botões que a clínica escolheu. Sem modelo
 * aprovado ainda, fica registrado no histórico e nada sai.
 */
async function prepareCloudAppointment(
  account: CloudAccount,
  m: {
    tenantId: string;
    patientId: string;
    appointmentId: string;
    templateName: string;
    reminderDays?: number;
    resendStep?: number;
    purpose: AgendaPurpose;
    to: string;
    data: AppointmentMessageData;
    fallbackBody: string;
  },
): Promise<Preparation> {
  const entry = {
    tenantId: m.tenantId,
    patientId: m.patientId,
    appointmentId: m.appointmentId,
    templateName: m.templateName,
    reminderDays: m.reminderDays,
    resendStep: m.resendStep,
  };
  const modelo = await approvedAgendaTemplate(m.tenantId, m.purpose);
  if (!modelo) {
    await recordSkip('template-pending', { ...entry, content: m.fallbackBody });
    return { kind: 'done', result: { success: false, error: 'template-pending' } };
  }
  const params = agendaParams(modelo.varKeys, m.data);
  const content = fillMetaBody(modelo.body, params);

  const rowId = await openOutboxRow({ ...entry, content });
  if (!rowId) return { kind: 'done', result: { success: false, error: 'outbox-write-failed' } };

  const provider: WhatsAppProvider = {
    async sendMessage(p) {
      try {
        const api = cloudClient(account);
        const crm = await import('@/crm/agenda-mirror');
        // Paciente escreveu nas últimas 24 horas: sai como mensagem comum com os
        // mesmos botões, que gasta das 1.000 grátis do mês em vez de pagar o
        // modelo (`crm/service-quota.ts`). Se a Meta disser que a janela fechou
        // nesse meio-tempo, vai o modelo aprovado.
        let r: { id: string } | null = null;
        if (await crm.patientWindowOpen(m.tenantId, p.to, m.patientId).catch(() => false)) {
          r = await api
            .sendButtons(p.to, content, modelo.buttons.map((b) => ({ id: b.payload, title: b.text })))
            .catch((e) => {
              if (e instanceof CloudApiError && e.windowClosed) return null;
              throw e;
            });
        }
        r ??= await api.sendTemplate(p.to, modelo.name, modelo.language, params, modelo.buttons.map((b) => b.payload));
        const externalId = r.id;
        // O id do WhatsApp vai para o histórico já: o "entregue" e a resposta do
        // paciente podem chegar antes de o espelho no CRM terminar.
        await closeAttempt(rowId, { success: true, messageId: externalId });
        // Com o CRM, o aviso aparece na conversa do paciente que já é do CRM.
        // Falhar aqui não desfaz o envio.
        await crm
          .mirrorAgendaToCrm(m.tenantId, { phone: p.to, text: content, externalId, buttons: modelo.buttons, patientId: m.patientId })
          .catch((e) => console.error('[agenda] aviso não foi para o CRM', e instanceof Error ? e.message : e));
        return { success: true, messageId: externalId };
      } catch (e) {
        return { success: false, error: e instanceof CloudApiError ? e.userMessage : 'send-failed' };
      }
    },
    parseWebhook: () => null,
  };
  return { kind: 'send', send: { rowId, provider, params: { to: m.to, body: content, ref: rowId } } };
}

/** Hands a prepared send to its provider and settles the history row. */
export async function deliverPrepared(send: PreparedSend): Promise<SendMessageResult> {
  const result = await send.provider.sendMessage(send.params);
  await closeAttempt(send.rowId, result);
  return result;
}

/**
 * Prepare and send in one go, for callers already running in the background —
 * the reminder cron and the BullMQ worker, where there is no response to race.
 */
export async function dispatchAppointmentMessage(
  appointmentId: string,
  kind: 'created' | 'reminder',
  opts: { reminderDays?: number; resendStep?: number } = {},
): Promise<SendMessageResult> {
  const prepared = await prepareAppointmentMessage(appointmentId, kind, opts);
  return prepared.kind === 'done' ? prepared.result : deliverPrepared(prepared.send);
}

// ─── Outbound: quotes ────────────────────────────────────────────────────────

export async function dispatchQuoteMessage(quoteId: string): Promise<SendMessageResult> {
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    select: {
      id: true,
      tenantId: true,
      publicToken: true,
      total: true,
      validUntil: true,
      patient: { select: { id: true, name: true, phoneEncrypted: true, deletedAt: true } },
      tenant: { select: { name: true } },
    },
  });
  if (!quote) return { success: false, error: 'quote-not-found' };
  if (quote.patient.deletedAt) return { success: false, error: 'patient-deleted' };

  const phone = safeDecrypt(quote.patient.phoneEncrypted, quote.tenantId);
  if (!phone) return { success: false, error: 'patient-without-phone' };

  const quoteData = {
    patientName: quote.patient.name,
    clinicName: quote.tenant.name,
    totalLabel: formatBRL(Number(quote.total)),
    validUntilLabel: wallDateBR(quote.validUntil),
    link: `${appUrl()}/orcamento/${quote.publicToken}`,
  };
  const body = buildQuoteSentBody(quoteData);

  // Pela API oficial, mensagem que a clínica começa precisa de modelo aprovado.
  // Sem um, fica registrado por que não saiu.
  const oficial = await activeCloudAccount(quote.tenantId);
  const pronta = oficial
    ? await clinicMessage(quote.tenantId, 'QUOTE_SENT', {
        nome: firstName(quoteData.patientName),
        clinica: quoteData.clinicName,
        valor: quoteData.totalLabel,
        validade: quoteData.validUntilLabel,
        link: quoteData.link,
      })
    : null;
  if (pronta) {
    const r = await sendApprovedTemplate({
      ...pronta,
      tenantId: quote.tenantId,
      patientId: quote.patient.id,
      quoteId: quote.id,
      historyName: WHATSAPP_TEMPLATES.quoteSent,
      to: normalizeBrazilPhone(phone),
      freeWhenOpen: true,
    });
    return { success: r.ok, error: r.error };
  }
  const outcome: ProviderOutcome = oficial
    ? { kind: 'skip', error: 'quote-unavailable' }
    : await resolveProvider(quote.tenantId, 'onCreate');
  if (outcome.kind === 'skip') {
    await recordSkip(outcome.error, {
      tenantId: quote.tenantId,
      patientId: quote.patient.id,
      quoteId: quote.id,
      templateName: WHATSAPP_TEMPLATES.quoteSent,
      content: body,
    });
    return { success: false, error: outcome.error };
  }

  const rowId = await openOutboxRow({
    tenantId: quote.tenantId,
    patientId: quote.patient.id,
    quoteId: quote.id,
    templateName: WHATSAPP_TEMPLATES.quoteSent,
    content: body,
  });
  if (!rowId) return { success: false, error: 'outbox-write-failed' };

  const result = await outcome.provider.sendMessage({
    to: normalizeBrazilPhone(phone),
    body,
    ref: rowId,
    ...(templatesEnabled()
      ? { templateName: WHATSAPP_TEMPLATES.quoteSent, templateParams: quoteTemplateParams(quoteData) }
      : {}),
  });

  await closeAttempt(rowId, result);
  return result;
}

// ─── Outbound: birthdays ─────────────────────────────────────────────────────

/**
 * O parabéns, pelo modelo que a clínica mandou a Meta aprovar. Para a Meta é
 * marketing: não vai para quem pediu para não receber mensagens nem para quem
 * desmarcou o parabéns na ficha. Sem modelo aprovado, não sai nada.
 */
export async function dispatchBirthdayMessage(patientId: string): Promise<SendMessageResult> {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    select: {
      tenantId: true,
      name: true,
      socialName: true,
      phoneEncrypted: true,
      active: true,
      deletedAt: true,
      whatsappOptOut: true,
      birthdayMessages: true,
      tenant: { select: { name: true } },
    },
  });
  if (!patient || !patient.active || patient.deletedAt) {
    return { success: false, error: 'patient-unavailable' };
  }
  if (!(await automationEnabled(patient.tenantId, 'birthday'))) return { success: false, error: 'automation-disabled' };
  if (patient.whatsappOptOut || !patient.birthdayMessages) return { success: false, error: 'patient-opted-out' };
  const phone = safeDecrypt(patient.phoneEncrypted, patient.tenantId);
  const to = phone && normalizeBrazilPhone(phone);
  if (!to) return { success: false, error: 'patient-without-phone' };
  const pronta = await clinicMessage(patient.tenantId, 'BIRTHDAY', { nome: firstName(patient.socialName || patient.name), clinica: patient.tenant.name });
  if (!pronta) return { success: false, error: 'birthday-unavailable' };
  const r = await sendApprovedTemplate({ ...pronta, tenantId: patient.tenantId, patientId, historyName: WHATSAPP_TEMPLATES.birthday, to });
  return { success: r.ok, error: r.error };
}

/** O aviso de retorno por procedimento. Quem escolhe os pacientes e evita repetir é `return-reminders.ts`. */
export async function dispatchReturnMessage(tenantId: string, patientId: string, reason: string): Promise<SendMessageResult> {
  const p = await prisma.patient.findFirst({
    where: { id: patientId, tenantId, active: true, deletedAt: null, whatsappOptOut: false },
    select: { name: true, socialName: true, phoneEncrypted: true, tenant: { select: { name: true } } },
  });
  if (!p) return { success: false, error: 'patient-unavailable' };
  const phone = safeDecrypt(p.phoneEncrypted, tenantId);
  const to = phone && normalizeBrazilPhone(phone);
  if (!to) return { success: false, error: 'patient-without-phone' };
  const pronta = await clinicMessage(tenantId, 'RETURN', { nome: firstName(p.socialName || p.name), clinica: p.tenant.name, motivo: reason });
  if (!pronta) return { success: false, error: 'return-unavailable' };
  const r = await sendApprovedTemplate({ ...pronta, tenantId, patientId, historyName: WHATSAPP_TEMPLATES.procedureReturn, to });
  return { success: r.ok, error: r.error };
}

/**
 * "Sua prótese chegou", com o link para marcar a instalação. Sai só pelo clique
 * da clínica; quem evita repetir é a ação do pedido.
 */
export async function dispatchProsthesisMessage(tenantId: string, patientId: string, work: string): Promise<SendMessageResult> {
  const p = await prisma.patient.findFirst({
    where: { id: patientId, tenantId, active: true, deletedAt: null },
    select: { name: true, socialName: true, phoneEncrypted: true, whatsappOptOut: true, tenant: { select: { name: true, slug: true, settings: true } } },
  });
  if (!p) return { success: false, error: 'patient-unavailable' };
  if (p.whatsappOptOut) return { success: false, error: 'patient-opted-out' };
  const phone = safeDecrypt(p.phoneEncrypted, tenantId);
  const to = phone && normalizeBrazilPhone(phone);
  if (!to) return { success: false, error: 'patient-without-phone' };
  const aprovado = (await clinicTemplatesEnabled(tenantId)) ? await approvedClinicTemplate(tenantId, 'PROSTHESIS') : null;
  if (!aprovado) return { success: false, error: 'prosthesis-unavailable' };
  // O texto promete um link: com o agendamento online desligado, ele abriria uma página sem horários.
  if (aprovado.varKeys.includes('link') && !readOnlineBooking(p.tenant.settings).enabled) return { success: false, error: 'booking-off' };
  const params = clinicParams(aprovado.varKeys, { nome: firstName(p.socialName || p.name), clinica: p.tenant.name, trabalho: work.toLowerCase(), link: `${appUrl()}/agendar/${p.tenant.slug}` });
  const r = await sendApprovedTemplate({ templateName: aprovado.name, language: aprovado.language, params, content: fillMetaBody(aprovado.body, params), tenantId, patientId, historyName: WHATSAPP_TEMPLATES.prosthesisArrived, to });
  return { success: r.ok, error: r.error };
}

/**
 * "Obrigado pela indicação", com o link de indicação de quem recebe. Sai só pelo
 * clique da clínica. Não diz quem foi indicado: ser paciente é dado de saúde.
 */
export async function dispatchReferralThanks(tenantId: string, patientId: string, link: string): Promise<SendMessageResult> {
  const p = await prisma.patient.findFirst({
    where: { id: patientId, tenantId, active: true, deletedAt: null },
    select: { name: true, socialName: true, phoneEncrypted: true, whatsappOptOut: true, tenant: { select: { name: true } } },
  });
  if (!p) return { success: false, error: 'patient-unavailable' };
  if (p.whatsappOptOut) return { success: false, error: 'patient-opted-out' };
  const phone = safeDecrypt(p.phoneEncrypted, tenantId);
  const to = phone && normalizeBrazilPhone(phone);
  if (!to) return { success: false, error: 'patient-without-phone' };
  const pronta = await clinicMessage(tenantId, 'REFERRAL', { nome: firstName(p.socialName || p.name), clinica: p.tenant.name, link });
  if (!pronta) return { success: false, error: 'referral-unavailable' };
  const r = await sendApprovedTemplate({ ...pronta, tenantId, patientId, historyName: WHATSAPP_TEMPLATES.referralThanks, to });
  return { success: r.ok, error: r.error };
}

/**
 * O convite para avaliar no Google. Quem pode receber e de quanto em quanto
 * tempo é com `review-invites-server.ts`. Devolve a linha do histórico, de onde
 * sai o entregue e o lido.
 */
export async function dispatchReviewInvite(tenantId: string, patientId: string, link: string): Promise<{ ok: boolean; messageId: string | null; error?: string }> {
  const p = await prisma.patient.findFirst({
    where: { id: patientId, tenantId, active: true, deletedAt: null },
    select: { name: true, socialName: true, phoneEncrypted: true, whatsappOptOut: true, tenant: { select: { name: true } } },
  });
  if (!p) return { ok: false, messageId: null, error: 'patient-unavailable' };
  if (p.whatsappOptOut) return { ok: false, messageId: null, error: 'patient-opted-out' };
  const phone = safeDecrypt(p.phoneEncrypted, tenantId);
  const to = phone && normalizeBrazilPhone(phone);
  if (!to) return { ok: false, messageId: null, error: 'patient-without-phone' };
  const pronta = await clinicMessage(tenantId, 'REVIEW', { nome: firstName(p.socialName || p.name), clinica: p.tenant.name, link });
  if (!pronta) return { ok: false, messageId: null, error: 'review-unavailable' };
  const r = await sendApprovedTemplate({ ...pronta, tenantId, patientId, historyName: WHATSAPP_TEMPLATES.reviewInvite, to });
  return { ok: r.ok, messageId: r.messageId, error: r.error };
}

/** O modelo aprovado deste aviso com os valores já no lugar, ou null (chave desligada ou nada aprovado). */
async function clinicMessage(tenantId: string, purpose: ClinicPurpose, data: Partial<Record<ClinicKey, string>>) {
  if (!(await clinicTemplatesEnabled(tenantId))) return null;
  const t = await approvedClinicTemplate(tenantId, purpose);
  if (!t) return null;
  const params = clinicParams(t.varKeys, data);
  return { templateName: t.name, language: t.language, params, content: fillMetaBody(t.body, params) };
}

// ─── Inbound: patient responses (webhook) ────────────────────────────────────

import { resolveResponseStatus } from './agenda-reply';
export { resolveResponseStatus, isAgendaButton, shortAnswerStatus } from './agenda-reply';

/** Avisos da agenda que pedem resposta. */
const AGENDA_TEMPLATES = [WHATSAPP_TEMPLATES.appointmentConfirmation, WHATSAPP_TEMPLATES.appointmentCreated];
const OPEN_STATUSES: AppointmentStatus[] = ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'];

/**
 * A consulta do aviso que o paciente respondeu, pelo id da mensagem citada (o
 * contexto que a Meta manda junto com a resposta e com o botão). Sem varrer
 * avisos: o id do WhatsApp aponta direto para a linha do histórico.
 */
export async function resolveAppointmentByReply(tenantId: string, contextId: string): Promise<string | null> {
  const row = await prisma.whatsAppMessage.findFirst({
    where: {
      tenantId,
      externalId: contextId,
      direction: 'OUTBOUND',
      templateName: { in: AGENDA_TEMPLATES },
      appointment: { status: { in: OPEN_STATUSES } },
    },
    select: { appointmentId: true },
  });
  return row?.appointmentId ?? null;
}

/**
 * Resolves which appointment an inbound message refers to by matching the
 * sender's phone against recent confirmation messages (bounded window). Meta
 * webhooks identify the sender only by phone, and phones are encrypted at rest,
 * so we decrypt the small set of candidates rather than querying by plaintext.
 */
export async function resolveAppointmentByPhone(
  fromPhone: string,
  tenantId?: string,
): Promise<string | null> {
  const target = normalizeBrazilPhone(fromPhone);
  if (!target) return null;

  // Match against both the booking and reminder messages, since a patient may
  // reply to either. A week's window covers appointments booked well ahead.
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const candidates = await prisma.whatsAppMessage.findMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      direction: 'OUTBOUND',
      templateName: { in: AGENDA_TEMPLATES },
      createdAt: { gte: since },
      appointment: { status: { in: OPEN_STATUSES } },
    },
    select: {
      tenantId: true,
      appointmentId: true,
      patient: { select: { phoneEncrypted: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  for (const c of candidates) {
    if (!c.appointmentId) continue;
    const phone = safeDecrypt(c.patient.phoneEncrypted, c.tenantId);
    if (phone && normalizeBrazilPhone(phone) === target) return c.appointmentId;
  }
  return null;
}

/**
 * Applies a patient's response to an appointment: updates the status and records
 * the INBOUND message. Returns whether a change was made.
 */
export async function applyAppointmentResponse(
  appointmentId: string,
  opts: {
    buttonReplyId?: string;
    text?: string;
    externalId?: string;
    tenantId?: string;
    /** A mensagem respondeu o próprio aviso (o contexto bate). Só assim texto conta. */
    repliedToReminder?: boolean;
  },
): Promise<boolean> {
  const status = resolveResponseStatus(opts.buttonReplyId, opts.text, { repliedToReminder: opts.repliedToReminder });
  if (!status) return false;

  const appt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, tenantId: true, patientId: true },
  });
  if (!appt) return false;

  // O único chamador hoje deriva o id de uma busca já escopada, então nada
  // vaza. Mas esta função é exportada: conferir o tenant quando ele é conhecido
  // impede que um chamador futuro confirme o agendamento de outra clínica.
  if (opts.tenantId && appt.tenantId !== opts.tenantId) return false;

  // A Meta reenvia o mesmo evento quando não recebe 200 a tempo: a resposta já registrada não conta de novo.
  if (
    opts.externalId &&
    (await prisma.whatsAppMessage.findFirst({
      where: { tenantId: appt.tenantId, externalId: opts.externalId, direction: 'INBOUND' },
      select: { id: true },
    }))
  ) {
    return false;
  }

  const antes = await appointmentSnapshot(appt.tenantId, appt.id);
  await prisma.appointment.update({
    where: { id: appt.id },
    // Cancelou pelo botão: quem cancelou foi o paciente.
    data: {
      status,
      ...(status === 'CANCELLED' ? { cancelledBy: 'PATIENT', cancelReason: 'Pelo WhatsApp' } : {}),
      ...(status === 'CONFIRMED' ? { confirmationSource: 'WHATSAPP' } : {}),
    },
  });

  await prisma.whatsAppMessage.create({
    data: {
      tenantId: appt.tenantId,
      patientId: appt.patientId,
      appointmentId: appt.id,
      direction: 'INBOUND',
      content: opts.text ?? opts.buttonReplyId ?? '',
      status: 'READ',
      externalId: opts.externalId ?? null,
    },
  });

  await auditAppointment(appt.tenantId, null, appt.id, `WHATSAPP_RESPONSE_${status}`, antes, { actorLabel: 'Paciente pelo WhatsApp', note: 'resposta do paciente' });

  return true;
}

/** O que fica no histórico quando o paciente escreve com as próprias palavras. O texto em si não é copiado para cá. */
export const PATIENT_WROTE = 'O paciente escreveu para a clínica.';

/**
 * O paciente respondeu com as próprias palavras ("vou sim, obrigada"). Isso não
 * confirma a consulta, mas para o reenvio da confirmação: daqui em diante é com
 * a recepção. Fica ligado ao paciente, e não a uma consulta, porque não dá para
 * saber de qual ele fala. Só em clínica que usa o reenvio.
 */
export async function recordPatientWrote(tenantId: string, fromPhone: string, externalId: string): Promise<number> {
  const target = normalizeBrazilPhone(fromPhone);
  if (!target) return 0;
  const usa = await prisma.whatsAppSession.findFirst({ where: { tenantId, NOT: { resendRules: { equals: Prisma.DbNull } } }, select: { id: true } });
  if (!usa || (await prisma.whatsAppMessage.findFirst({ where: { tenantId, externalId, direction: 'INBOUND' }, select: { id: true } }))) return 0;
  const abertas = await prisma.appointment.findMany({
    where: {
      tenantId,
      status: { in: OPEN_STATUSES },
      // Folga de um dia: o começo é hora de parede, e aqui não precisa ser exato.
      startTime: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      messages: { some: { direction: 'OUTBOUND', templateName: { in: AGENDA_TEMPLATES } } },
    },
    distinct: ['patientId'],
    select: { patientId: true, patient: { select: { phoneEncrypted: true } } },
    take: 5000,
  });
  // Mãe e filho no mesmo número: vale para os dois.
  const quem = abertas.filter((a) => {
    const phone = safeDecrypt(a.patient.phoneEncrypted, tenantId);
    return phone && normalizeBrazilPhone(phone) === target;
  });
  if (!quem.length) return 0;
  const r = await prisma.whatsAppMessage.createMany({
    data: quem.map((a) => ({ tenantId, patientId: a.patientId, direction: 'INBOUND' as const, content: PATIENT_WROTE, status: 'READ' as const, externalId })),
  });
  return r.count;
}

/** A Meta recusou um envio nosso porque a pessoa parou de receber marketing: marca o paciente. */
export async function optOutByMessage(tenantId: string, externalId: string): Promise<void> {
  const m = await prisma.whatsAppMessage.findFirst({ where: { tenantId, externalId, direction: 'OUTBOUND' }, select: { patientId: true } });
  if (m) await prisma.patient.updateMany({ where: { id: m.patientId, tenantId }, data: { whatsappOptOut: true } });
}

/**
 * Marks the patient behind a phone number as opted out of campaigns. Phones are
 * encrypted at rest, so we decrypt the tenant's patients to find the match —
 * bounded by tenant, and only for patients who could actually be messaged.
 */
export async function optOutByPhone(fromPhone: string, tenantId: string): Promise<boolean> {
  const target = normalizeBrazilPhone(fromPhone);
  if (!target) return false;

  const patients = await prisma.patient.findMany({
    where: { tenantId, deletedAt: null, whatsappOptOut: false },
    select: { id: true, phoneEncrypted: true },
    take: 5000,
  });

  for (const p of patients) {
    const phone = safeDecrypt(p.phoneEncrypted, tenantId);
    if (phone && normalizeBrazilPhone(phone) === target) {
      await prisma.patient.update({ where: { id: p.id }, data: { whatsappOptOut: true } });
      await prisma.auditLog.create({
        data: {
          tenantId,
          action: 'WHATSAPP_OPT_OUT',
          entity: 'Patient',
          entityId: p.id,
        },
      });
      return true;
    }
  }
  return false;
}

/** Updates delivery status (delivered/read/failed) for a message by externalId. */
export async function applyMessageStatus(
  externalId: string,
  status: 'sent' | 'delivered' | 'read' | 'failed',
  /** Motivo da Meta quando falhou, para a clínica ver por que não chegou. */
  error?: string | null,
  tenantId?: string,
): Promise<void> {
  const map: Record<string, { status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'; field?: 'deliveredAt' | 'readAt' }> = {
    sent: { status: 'SENT' },
    delivered: { status: 'DELIVERED', field: 'deliveredAt' },
    read: { status: 'READ', field: 'readAt' },
    failed: { status: 'FAILED' },
  };
  const m = map[status];
  if (!m) return;

  // Só para frente: o "entregue" atrasado não apaga o "lida".
  await prisma.whatsAppMessage.updateMany({
    where: { externalId, status: { in: statusesBefore(m.status) }, ...(tenantId ? { tenantId } : {}) },
    data: {
      status: m.status,
      ...(m.field ? { [m.field]: new Date() } : {}),
      ...(m.status === 'FAILED' && error ? { errorMessage: error } : {}),
    },
  });
}

// ─── Outbound: modelos aprovados (cobrança, orçamento, aniversário, campanha) ─

export interface CollectionSend {
  tenantId: string;
  patientId: string;
  /** Número já no formato da Meta (55 + DDD + número). */
  to: string;
  templateName: string;
  language: string;
  params: string[];
  /** O texto como o paciente lê, para o histórico. */
  content: string;
}

export interface TemplateSend extends CollectionSend {
  quoteId?: string;
  /** Como a mensagem aparece no histórico. Sem isto, o nome do modelo. */
  historyName?: string;
  /** Conversa aberta (paciente escreveu nas últimas 24 horas): vai como mensagem comum, que não paga modelo. */
  freeWhenOpen?: boolean;
}

/**
 * Manda um modelo aprovado e deixa a linha no histórico do WhatsApp (enviada,
 * entregue, lida ou falhou, com o motivo). Devolve o id da linha do histórico.
 */
export async function sendApprovedTemplate(m: TemplateSend): Promise<{ ok: boolean; messageId: string | null; error?: string; code?: number }> {
  const entry = { tenantId: m.tenantId, patientId: m.patientId, quoteId: m.quoteId, templateName: m.historyName ?? m.templateName, content: m.content };
  const account = await activeCloudAccount(m.tenantId);
  if (!account) {
    await recordSkip('not-configured', entry);
    return { ok: false, messageId: null, error: 'not-configured' };
  }
  const rowId = await openOutboxRow(entry);
  if (!rowId) return { ok: false, messageId: null, error: 'outbox-write-failed' };
  let result: SendMessageResult;
  let code: number | undefined;
  try {
    const api = cloudClient(account);
    let r: { id: string } | null = null;
    if (m.freeWhenOpen) {
      const { patientWindowOpen } = await import('@/crm/agenda-mirror');
      if (await patientWindowOpen(m.tenantId, m.to, m.patientId).catch(() => false)) {
        r = await api.sendText(m.to, m.content).catch((e) => {
          if (e instanceof CloudApiError && e.windowClosed) return null;
          throw e;
        });
      }
    }
    r ??= await api.sendTemplate(m.to, m.templateName, m.language, m.params);
    result = { success: true, messageId: r.id };
  } catch (e) {
    if (e instanceof CloudApiError) code = e.code;
    result = { success: false, error: e instanceof CloudApiError ? e.userMessage : 'send-failed' };
  }
  await closeAttempt(rowId, result);
  return { ok: result.success, messageId: rowId, error: result.success ? undefined : friendlyError(result.error ?? 'send-failed'), code };
}

/** O aviso da régua de cobrança (financeiro completo). */
export const sendCollectionTemplate = (m: CollectionSend) => sendApprovedTemplate(m);
