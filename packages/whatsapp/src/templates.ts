/**
 * Message templates for the three transactional flows DreamClin sends.
 *
 * The `name` constants mirror the template names that must be registered and
 * approved in the Meta WhatsApp Manager (see docs/WHATSAPP_SETUP.md). The body
 * builders produce the plain-text fallback used by the mock provider in dev and
 * by Meta's free-form session messages; the structured template params are what
 * Meta substitutes into the approved template at send time.
 */

export const WHATSAPP_TEMPLATES = {
  appointmentCreated: 'appointment_created',
  appointmentConfirmation: 'appointment_confirmation',
  quoteSent: 'quote_sent',
  /** Birthday greetings only go out over a clinic's own paired line. */
  birthday: 'birthday_greeting',
  /** Revisão ou hora de repetir um procedimento. */
  procedureReturn: 'procedure_return',
  prosthesisArrived: 'prosthesis_arrived',
  referralThanks: 'referral_thanks',
  reviewInvite: 'review_invite',
} as const;

export type WhatsAppTemplateName =
  (typeof WHATSAPP_TEMPLATES)[keyof typeof WHATSAPP_TEMPLATES];

/** Reply buttons attached to the confirmation message. Ids are stable and are
 *  what the webhook maps back to an appointment status. The patient is only
 *  offered Confirmar/Reagendar; a typed "cancelar" is still understood, just
 *  not advertised. */
export const CONFIRMATION_BUTTONS = [
  { id: 'confirm', title: 'Confirmar' },
  { id: 'reschedule', title: 'Reagendar' },
] as const;

/** O convite no texto aponta para os botões Confirmar/Reagendar que a API
 *  oficial manda junto (sem "responda 1 ou 2": o paciente toca no botão). */
export const CONFIRMATION_PROMPT = 'Toque em *Confirmar* ou *Reagendar* aqui embaixo.';

/** O convite antigo, numerado. Texto salvo com ele troca para o novo. */
export const LEGACY_CONFIRMATION_PROMPT = 'Responda *1* para confirmar ou *2* para reagendar.';

export type ConfirmationButtonId = (typeof CONFIRMATION_BUTTONS)[number]['id'];

export interface AppointmentMessageData {
  patientName: string;
  clinicName: string;
  professionalName: string;
  procedureName?: string | null;
  /** e.g. "quinta-feira, 28/05" */
  dateLabel: string;
  /** e.g. "14:30" */
  timeLabel: string;
}

/** First name only — friendlier and avoids overrunning the bubble. */
export function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] ?? full;
}

/**
 * Ordered body variables for the appointment templates, matching {{1}}..{{5}}
 * in the approved Meta template. Keys are numeric strings so the provider's
 * `Object.values(...)` yields them in the right order. Professional + procedure
 * share {{5}} so there's never an empty variable (Meta rejects those).
 */
export function appointmentTemplateParams(d: AppointmentMessageData): Record<string, string> {
  return {
    '1': firstName(d.patientName),
    '2': d.clinicName,
    '3': d.dateLabel,
    '4': d.timeLabel,
    '5': d.procedureName ? `${d.professionalName} (${d.procedureName})` : d.professionalName,
  };
}

export function buildAppointmentCreatedBody(d: AppointmentMessageData): string {
  const proc = d.procedureName ? ` (${d.procedureName})` : '';
  return (
    `Olá, ${firstName(d.patientName)}! 👋\n\n` +
    `Seu agendamento na *${d.clinicName}* foi registrado:\n\n` +
    `📅 ${d.dateLabel} às ${d.timeLabel}\n` +
    `👩‍⚕️ ${d.professionalName}${proc}\n\n` +
    `Podemos confirmar sua presença?\n${CONFIRMATION_PROMPT}`
  );
}

export function buildAppointmentConfirmationBody(d: AppointmentMessageData): string {
  const proc = d.procedureName ? ` (${d.procedureName})` : '';
  return (
    `Olá, ${firstName(d.patientName)}! Passando para lembrar do seu horário na ` +
    `*${d.clinicName}*:\n\n` +
    `📅 ${d.dateLabel} às ${d.timeLabel}\n` +
    `👩‍⚕️ ${d.professionalName}${proc}\n\n` +
    `Podemos confirmar sua presença?\n${CONFIRMATION_PROMPT}`
  );
}

export interface QuoteMessageData {
  patientName: string;
  clinicName: string;
  /** Already formatted, e.g. "R$ 2.450,00" */
  totalLabel: string;
  /** e.g. "15/07/2026" */
  validUntilLabel: string;
  link: string;
}

export function buildQuoteSentBody(d: QuoteMessageData): string {
  return (
    `Olá, ${firstName(d.patientName)}! 😊\n\n` +
    `A *${d.clinicName}* preparou um orçamento para você no valor de ` +
    `*${d.totalLabel}*.\n\n` +
    `Você pode visualizar os detalhes e responder por aqui:\n${d.link}\n\n` +
    `Válido até ${d.validUntilLabel}.`
  );
}

export interface BirthdayMessageData {
  patientName: string;
  clinicName: string;
}

/** Default greeting. Clinics can override it with their own text. */
export function buildBirthdayBody(d: BirthdayMessageData): string {
  return (
    `Feliz aniversário, ${firstName(d.patientName)}! 🎉\n\n` +
    `Toda a equipe da *${d.clinicName}* deseja um dia muito especial para você. ` +
    `Que venha um ano cheio de saúde e muitos sorrisos! 😁`
  );
}

/**
 * Applies a clinic's custom birthday text. `{nome}` and `{clinica}` are the two
 * placeholders offered in the settings UI; anything else is left untouched.
 */
export function renderBirthdayTemplate(template: string, d: BirthdayMessageData): string {
  return template
    .replace(/\{nome\}/gi, firstName(d.patientName))
    .replace(/\{clinica\}/gi, d.clinicName)
    .trim();
}

/** As variáveis que a clínica pode usar nos textos de agendamento. */
export const APPOINTMENT_PLACEHOLDERS = [
  { key: 'nome', desc: 'primeiro nome do paciente' },
  { key: 'clinica', desc: 'nome da clínica' },
  { key: 'data', desc: 'ex.: quinta-feira, 28/05' },
  { key: 'hora', desc: 'ex.: 14:30' },
  { key: 'profissional', desc: 'quem vai atender' },
  { key: 'procedimento', desc: 'procedimento marcado, se houver' },
] as const;

/**
 * Aplica o texto que a clínica escreveu para as mensagens de agendamento.
 *
 * Só substitui as variáveis conhecidas; qualquer outra chave entre chaves fica
 * como está, porque apagar silenciosamente o que a pessoa digitou é pior do que
 * mostrar o texto literal e ela perceber o engano.
 *
 * `{procedimento}` some junto com o separador que vier antes dele quando não há
 * procedimento marcado — senão sobra " - " pendurado no fim da frase.
 */
export function renderAppointmentTemplate(template: string, d: AppointmentMessageData): string {
  const semProcedimento = !d.procedureName?.trim();

  return template
    .replace(/\s*[-–—·|]?\s*\{procedimento\}/gi, semProcedimento ? '' : ` ${d.procedureName}`)
    .replace(/\{nome\}/gi, firstName(d.patientName))
    .replace(/\{clinica\}/gi, d.clinicName)
    .replace(/\{data\}/gi, d.dateLabel)
    .replace(/\{hora\}/gi, d.timeLabel)
    .replace(/\{profissional\}/gi, d.professionalName)
    .trim();
}

/** Ordered body variables for the quote_sent template ({{1}}..{{5}}). */
export function quoteTemplateParams(d: QuoteMessageData): Record<string, string> {
  return {
    '1': firstName(d.patientName),
    '2': d.clinicName,
    '3': d.totalLabel,
    '4': d.link,
    '5': d.validUntilLabel,
  };
}
