import { NextResponse } from 'next/server';
import { parseCloudWebhook, verifyMetaSignature } from '@clinicaiq/whatsapp';
import { accountByPhoneNumberId, accountByWabaId } from '@/lib/cloud-account';
import { AGENDA_PAYLOADS as PAYLOADS } from '@/lib/agenda-options';
import { applyTemplateStatus } from '@/lib/agenda-templates-sync';
import { applyChatStatus, ingestChat } from '@/crm/chat-ingest';
import { META_OPT_OUT_CODE, markLeadsOptOutByPhone, markOptOutByMessage } from '@/crm/cloud-send';
import { isStopRequest } from '@/lib/stop-request';
import { afterInbound } from '@/crm/inbound';
import { crmKnowsPatient } from '@/crm/agenda-mirror';
import { getTenantModules } from '@/lib/access';
import { secretMatches } from '@/lib/bearer';
import {
  applyAppointmentResponse,
  applyMessageStatus,
  isAgendaButton,
  optOutByMessage,
  optOutByPhone,
  recordPatientWrote,
  resolveAppointmentByPhone,
  resolveAppointmentByReply,
  shortAnswerStatus,
} from '@/lib/whatsapp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const AGENDA_PAYLOADS = new Set<string>(PAYLOADS);

/**
 * Webhook da API oficial do WhatsApp (Cloud API): as conversas do CRM e as
 * respostas aos avisos da agenda (com ou sem CRM).
 *
 * Cada evento traz o `phone_number_id` do número que recebeu: é por ele que se
 * descobre a clínica. A situação dos modelos vem pela conta (WABA). A
 * assinatura da Meta (`X-Hub-Signature-256`) é conferida antes de qualquer
 * coisa; sem `META_APP_SECRET`, nada é aceito.
 *
 * O webhook antigo (/api/webhooks/whatsapp, um número fixo) continua como está.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (
    url.searchParams.get('hub.mode') === 'subscribe' &&
    secretMatches(url.searchParams.get('hub.verify_token'), process.env.META_WEBHOOK_VERIFY_TOKEN)
  ) {
    return new NextResponse(url.searchParams.get('hub.challenge') ?? '', { status: 200 });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get('x-hub-signature-256'), process.env.META_APP_SECRET)) {
    // Sem isto a recusa é silenciosa: a Meta mostra o evento como entregue e nada entra no CRM.
    console.warn('[meta webhook] assinatura recusada', process.env.META_APP_SECRET ? 'confira META_APP_SECRET' : 'META_APP_SECRET ausente');
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  // Clínica de cada número. O CRM é opcional: sem ele, só os avisos da agenda.
  const tenants = new Map<string, { tenantId: string; crm: boolean } | null>();
  const tenantOf = async (phoneNumberId: string) => {
    if (!tenants.has(phoneNumberId)) {
      const account = await accountByPhoneNumberId(phoneNumberId);
      tenants.set(phoneNumberId, account?.active ? { tenantId: account.tenantId, crm: (await getTenantModules(account.tenantId)).crm } : null);
    }
    return tenants.get(phoneNumberId) ?? null;
  };

  // A Meta reenvia o que não recebeu 200; um evento ruim não pode travar os outros.
  for (const ev of parseCloudWebhook(body)) {
    try {
      if (ev.kind === 'template') {
        const account = await accountByWabaId(ev.wabaId);
        if (account) await applyTemplateStatus(account.tenantId, ev.templateId, ev.event, ev.reason);
        continue;
      }

      const t = await tenantOf(ev.phoneNumberId);
      if (!t) continue;
      const { tenantId } = t;

      if (ev.kind === 'status') {
        await applyMessageStatus(ev.id, ev.status.toLowerCase() as Lowercase<typeof ev.status>, ev.error, tenantId);
        if (t.crm) await applyChatStatus(tenantId, ev.id, ev.status, ev.error);
        // Parou de receber marketing: as próximas transmissões pulam essa pessoa.
        if (ev.status === 'FAILED' && ev.errorCode === META_OPT_OUT_CODE) {
          await optOutByMessage(tenantId, ev.id);
          if (t.crm) await markOptOutByMessage(tenantId, ev.id);
        }
        continue;
      }

      // Resposta a um aviso da agenda: o botão do aviso, ou "1"/"sim" dado com o
      // "responder" em cima do próprio aviso. Texto solto não mexe na consulta.
      let tocouBotaoDaAgenda = false;
      let respondeuAgenda = false;
      if (ev.kind === 'message') {
        const text = ev.content.text ?? undefined;
        const buttonReplyId = ev.content.buttonId;
        const contextId = ev.content.contextId;
        const botao = isAgendaButton(buttonReplyId);
        if (botao || (contextId && shortAnswerStatus(text))) {
          // Pelo aviso citado; pelo telefone só quando é botão e a Meta não mandou o contexto.
          let appointmentId = contextId ? await resolveAppointmentByReply(tenantId, contextId) : null;
          const repliedToReminder = !!appointmentId;
          if (!appointmentId && botao && !contextId) appointmentId = await resolveAppointmentByPhone(ev.from, tenantId);
          const aplicou = appointmentId
            ? await applyAppointmentResponse(appointmentId, { buttonReplyId, text, externalId: ev.id, tenantId, repliedToReminder })
            : false;
          respondeuAgenda = aplicou;
          tocouBotaoDaAgenda = aplicou && AGENDA_PAYLOADS.has(buttonReplyId ?? '');
        }
      }

      // Escreveu com as próprias palavras: a consulta não muda, mas o reenvio da confirmação para.
      if (ev.kind === 'message' && !respondeuAgenda) await recordPatientWrote(tenantId, ev.from, ev.id);

      // Pediu para não receber mais: fora das campanhas, do parabéns e das transmissões.
      // Os lembretes de consulta continuam.
      if (ev.kind === 'message' && !ev.content.buttonId && isStopRequest(ev.content.text)) {
        await optOutByPhone(ev.from, tenantId);
        await markLeadsOptOutByPhone(tenantId, ev.from);
      }

      if (!t.crm) continue;
      // Paciente que não é do CRM respondeu ao lembrete da agenda: a resposta
      // fica só na agenda, sem abrir conversa no CRM.
      if (ev.kind === 'message' && respondeuAgenda && !(await crmKnowsPatient(tenantId, ev.from))) continue;
      const r = await ingestChat(tenantId, {
        externalId: ev.id,
        direction: ev.kind === 'message' ? 'INBOUND' : 'OUTBOUND',
        origin: ev.kind === 'message' ? 'CONTACT' : 'PHONE',
        phone: ev.kind === 'message' ? ev.from : ev.to,
        contactName: ev.kind === 'message' ? ev.contactName : null,
        kind: ev.content.kind,
        text: ev.content.text,
        mediaRef: ev.content.mediaRef,
        mimeType: ev.content.mimeType,
        ad: ev.content.ad,
        at: ev.at,
      });

      if (ev.kind === 'message' && r.recorded) {
        // Ligar a conversa, captação e robô aqui mesmo, antes de responder à Meta
        // com `after()`, em produção, não rodava — número novo
        // ficava na Entrada e o robô não começava. Se demorar e a Meta reenviar,
        // a mensagem já gravada não roda de novo (`recorded: false`).
        // Quem tocou Confirmar no lembrete não deve cair no menu do robô.
        await afterInbound(tenantId, r.conversationId, r.messageId, { skipBot: tocouBotaoDaAgenda }).catch((e) =>
          console.error('[meta webhook] depois da mensagem falhou', e instanceof Error ? e.message : e),
        );
      }
    } catch (e) {
      console.error('[meta webhook] evento não processado', e instanceof Error ? e.message : e);
    }
  }

  return NextResponse.json({ ok: true });
}
