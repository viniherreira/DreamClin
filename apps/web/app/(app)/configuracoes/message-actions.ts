'use server';

import { prisma } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { z } from '@/lib/zod';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { buildBirthdayBody } from '@clinicaiq/whatsapp';
import { clinicTemplatesEnabled } from '@/lib/feature-flags';
import { DEFAULT_AGENDA_TEXT, agendaText, toMetaTemplate, withButtonPrompt, type AgendaPurpose } from '@/lib/agenda-templates';
import { AGENDA_PAYLOADS, agendaButtonsOr, checkAgendaButtons, readReminderDays, type AgendaButton } from '@/lib/agenda-options';
import { agendaTemplateViews, refreshAgendaTemplates, submitAgendaTemplate, type AgendaTemplateView } from '@/lib/agenda-templates-sync';
import { activeCloudAccount } from '@/lib/cloud-account';
import { createTemplate, listTemplateRows, syncTemplates, type NewTemplateInput, type TemplateRow } from '@/lib/whatsapp-templates';
import { requireOwner } from './owner';

// ─── Mensagens automáticas ─────────────────────────────────────────────────────

export interface MessageSettings {
  notifyOnCreate: boolean;
  notifyReminder: boolean;
  notifyBirthday: boolean;
  /** Nulo = a clínica nunca editou e usa o texto padrão do sistema. */
  createdMessage: string | null;
  reminderMessage: string | null;
  birthdayMessage: string | null;
  /** Quantos dias antes da consulta sai cada lembrete (0 = no dia). */
  reminderDays: number[];
  /** Os botões de cada aviso da agenda (os padrão, se a clínica nunca mexeu). */
  createdButtons: AgendaButton[];
  reminderButtons: AgendaButton[];
  /** Os padrões, para mostrar como ponto de partida na tela. */
  defaults: { created: string; reminder: string; birthday: string };
  /** Com a API oficial: a situação de cada aviso da agenda na Meta. Nulo = sem API oficial. */
  official: { created: AgendaTemplateView; reminder: AgendaTemplateView } | null;
}

/**
 * O que a clínica manda hoje, e os textos padrão ao lado.
 *
 * Os padrões viajam junto de propósito: editar tem que ser mudar uma frase, não
 * escrever do zero numa caixa vazia. A tela pré-preenche com eles.
 */
export async function getMessageSettings(): Promise<MessageSettings> {
  const { tenantId } = await requireOwner();
  const session = await prisma.whatsAppSession.findUnique({
    where: { tenantId },
    select: {
      notifyOnCreate: true,
      notifyReminder: true,
      notifyBirthday: true,
      createdMessage: true,
      reminderMessage: true,
      birthdayMessage: true,
      reminderDays: true,
      createdButtons: true,
      reminderButtons: true,
    },
  });

  // Com a API oficial, a tela mostra o que a Meta disse de cada texto (e pergunta
  // de novo pelo que ainda está em análise).
  const conta = await activeCloudAccount(tenantId);
  let official: MessageSettings['official'] = null;
  if (conta) {
    await refreshAgendaTemplates(tenantId).catch(() => undefined);
    const views = await agendaTemplateViews(tenantId);
    official = { created: views.APPOINTMENT_CREATED, reminder: views.APPOINTMENT_REMINDER };
  }

  return {
    notifyOnCreate: session?.notifyOnCreate ?? true,
    notifyReminder: session?.notifyReminder ?? true,
    notifyBirthday: session?.notifyBirthday ?? false,
    createdMessage: session?.createdMessage ? withButtonPrompt(session.createdMessage) : null,
    reminderMessage: session?.reminderMessage ? withButtonPrompt(session.reminderMessage) : null,
    birthdayMessage: session?.birthdayMessage ?? null,
    reminderDays: session ? readReminderDays(session.reminderDays) : [1],
    createdButtons: agendaButtonsOr(session?.createdButtons),
    reminderButtons: agendaButtonsOr(session?.reminderButtons),
    // Com as variáveis, não com um paciente de exemplo: salvar sem mexer não
    // pode mandar "Olá, Maria!" para todo mundo.
    defaults: {
      created: DEFAULT_AGENDA_TEXT.APPOINTMENT_CREATED,
      reminder: DEFAULT_AGENDA_TEXT.APPOINTMENT_REMINDER,
      birthday: buildBirthdayBody({ patientName: '{nome}', clinicName: '{clinica}' }),
    },
    official,
  };
}

const messagesSchema = z.object({
  notifyOnCreate: z.boolean(),
  notifyReminder: z.boolean(),
  notifyBirthday: z.boolean(),
  createdMessage: z.string().trim().max(900),
  reminderMessage: z.string().trim().max(900),
  birthdayMessage: z.string().trim().max(600),
  reminderDays: z.array(z.number().int()).max(5),
  createdButtons: z.array(z.object({ payload: z.enum(AGENDA_PAYLOADS as [AgendaButton['payload'], ...AgendaButton['payload'][]]), text: z.string().max(60) })).max(3),
  reminderButtons: z.array(z.object({ payload: z.enum(AGENDA_PAYLOADS as [AgendaButton['payload'], ...AgendaButton['payload'][]]), text: z.string().max(60) })).max(3),
});

export async function saveMessageSettings(
  input: z.infer<typeof messagesSchema>,
): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'configuracoes');
  if (semAcesso) return { ok: false, message: semAcesso };

  const parsed = messagesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Dados inválidos.' };
  }
  const d = parsed.data;

  const reminderDays = readReminderDays(d.reminderDays);
  if (d.notifyReminder && reminderDays.length === 0) {
    return { ok: false, message: 'Lembrete antes da consulta: escolha pelo menos um dia, ou desligue o lembrete.' };
  }

  // Com a API oficial, o texto vira modelo da Meta: o que a Meta não aceita
  // nem chega a ser salvo, para a clínica corrigir na hora.
  const conta = await activeCloudAccount(tenantId);
  const textos: Record<AgendaPurpose, string> = {
    APPOINTMENT_CREATED: agendaText('APPOINTMENT_CREATED', d.createdMessage),
    APPOINTMENT_REMINDER: agendaText('APPOINTMENT_REMINDER', d.reminderMessage),
  };
  const botoes = {} as Record<AgendaPurpose, AgendaButton[]>;
  for (const [p, nome, lista] of [
    ['APPOINTMENT_CREATED', 'Ao marcar a consulta', d.createdButtons],
    ['APPOINTMENT_REMINDER', 'Lembrete antes da consulta', d.reminderButtons],
  ] as const) {
    const b = checkAgendaButtons([...lista]);
    if (!b.ok) return { ok: false, message: `${nome}: ${b.message}` };
    botoes[p] = b.buttons;
    if (conta) {
      const r = toMetaTemplate(textos[p]);
      if (!r.ok) return { ok: false, message: `${nome}: ${r.message}` };
    }
  }

  const existe = await prisma.whatsAppSession.findUnique({
    where: { tenantId },
    select: { tenantId: true },
  });
  if (!existe && !conta) {
    return {
      ok: false,
      message: 'Conecte o WhatsApp da clínica antes de configurar as mensagens.',
    };
  }

  // Vazio (ou igual ao padrão) volta a ser nulo: nulo quer dizer "usa o padrão",
  // e string vazia mandaria mensagem em branco para o paciente.
  const proprio = (texto: string, padrao: string) => (texto && texto !== padrao ? texto : null);
  const aniversarioNaTela = !(conta && (await clinicTemplatesEnabled(tenantId)));
  const valores = {
    notifyOnCreate: d.notifyOnCreate,
    notifyReminder: d.notifyReminder,
    // Com os textos oficiais, o aniversário é salvo no bloco dele (clinic-template-actions.ts).
    ...(aniversarioNaTela ? { notifyBirthday: d.notifyBirthday, birthdayMessage: d.birthdayMessage || null } : {}),
    createdMessage: proprio(d.createdMessage, DEFAULT_AGENDA_TEXT.APPOINTMENT_CREATED),
    reminderMessage: proprio(d.reminderMessage, DEFAULT_AGENDA_TEXT.APPOINTMENT_REMINDER),
    reminderDays,
    createdButtons: botoes.APPOINTMENT_CREATED.map((b) => ({ payload: b.payload, text: b.text })),
    reminderButtons: botoes.APPOINTMENT_REMINDER.map((b) => ({ payload: b.payload, text: b.text })),
  };
  // Só com a API oficial uma clínica sem a linha de QR guarda os textos.
  await prisma.whatsAppSession.upsert({ where: { tenantId }, create: { tenantId, ...valores }, update: valores });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: 'UPDATE',
      entity: 'WhatsAppSession',
      entityId: tenantId,
    },
  });

  // Texto novo vai para a Meta aprovar; até lá sai o último aprovado.
  let message: string | undefined;
  if (conta) {
    const enviados: string[] = [];
    for (const p of ['APPOINTMENT_CREATED', 'APPOINTMENT_REMINDER'] as const) {
      const r = await submitAgendaTemplate(tenantId, p, textos[p], conta, botoes[p]);
      if (!r.ok) message = `Salvo, mas a Meta não recebeu o texto: ${r.message}`;
      else if (r.submitted) enviados.push(p);
    }
    if (!message && enviados.length) {
      message = 'Salvo. O texto novo foi para a Meta aprovar (costuma levar minutos); até lá, sai o texto aprovado antes.';
    }
  }

  revalidatePath('/configuracoes');
  revalidatePath('/whatsapp');
  return { ok: true, message };
}

/**
 * Registra, de uma vez, que os pacientes já autorizaram receber campanha.
 *
 * Existe como botão e não como script porque quem declara isso é o responsável
 * pela clínica, não nós: a ação fica no registro de auditoria com o nome de quem
 * clicou, a data e quantos pacientes foram marcados. Se alguém perguntar depois
 * de onde veio esse aceite, o registro responde.
 *
 * Quem pediu SAIR fica de fora. Um "todos aceitaram" não desfaz uma recusa que o
 * paciente escreveu com as próprias mãos.
 */
export async function declararAceiteDeCampanhaParaTodos(): Promise<{
  ok: boolean;
  marcados?: number;
  message?: string;
}> {
  const { tenantId, userId } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'privacidade');
  if (semAcesso) return { ok: false, message: semAcesso };

  const { count } = await prisma.patient.updateMany({
    where: {
      tenantId,
      deletedAt: null,
      marketingConsentAt: null,
      whatsappOptOut: false,
    },
    data: { marketingConsentAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: `MARKETING_CONSENT_DECLARADO_EM_BLOCO_${count}`,
      entity: 'Patient',
      // A ação é da clínica inteira, não de um paciente — o alvo é o tenant.
      entityId: tenantId,
    },
  });

  revalidatePath('/configuracoes');
  revalidatePath('/campanhas');
  return { ok: true, marcados: count };
}

// ─── Modelos do WhatsApp ─────────────────────────────────────────────────────────

/** Os modelos da API oficial da clínica (os da agenda e os livres), para a aba Modelos. */
export async function getWhatsAppTemplates(): Promise<{ templates: TemplateRow[]; connected: boolean }> {
  const { tenantId } = await requireOwner();
  const [templates, conta] = await Promise.all([listTemplateRows(tenantId), activeCloudAccount(tenantId)]);
  return { templates, connected: Boolean(conta) };
}

async function templateGuard(): Promise<{ ok: true; tenantId: string } | { ok: false; message: string }> {
  const { tenantId } = await requireOwner();
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'configuracoes'));
  return bloqueio ? { ok: false, message: bloqueio } : { ok: true, tenantId };
}

function revalidateTemplates() {
  revalidatePath('/configuracoes');
  revalidatePath('/crm/automacoes/modelos');
}

/** Traz da Meta a situação de todos os modelos (aprovado, em análise, recusado). */
export async function syncWhatsAppTemplates(): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await templateGuard();
  if (!g.ok) return g;
  const r = await syncTemplates(g.tenantId);
  if (!r.ok) return r;
  revalidateTemplates();
  return { ok: true };
}

/** Cria um modelo e manda para a Meta aprovar. */
export async function createWhatsAppTemplate(input: NewTemplateInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await templateGuard();
  if (!g.ok) return g;
  const r = await createTemplate(g.tenantId, input);
  if (r.ok) revalidateTemplates();
  return r;
}
