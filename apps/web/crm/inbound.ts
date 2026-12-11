import { decrypt, getTenantClient, prisma } from '@clinicaiq/db';
import { readCrmPrefs } from './crm-prefs';
import { runBotOnInbound } from './bot';
import { distributeConversation } from './assignment';
import { applyOrigin, originOf, readAd } from './ad-origin';
import { captureOrigin } from './origin';
import { captureGoogleOrigin } from './google-link';
import { applyCapture } from './capture';
import { applyProcedureTags } from './auto-tags';
import { acceptConversation, classifyConversation } from './conversations';
import { queueStageAutomations } from './stage-queue';

/**
 * O que acontece no CRM depois de gravada uma mensagem do contato que chegou
 * pela API oficial (webhook da Meta): ligar a conversa, registrar o pedido de sair, a captação
 * (palavras da primeira mensagem viram lead com tag), o lead automático do
 * número novo (em Novo, sem Aceitar), dar um responsável (distribuição) e
 * deixar o robô responder.
 */

export const OPT_OUT = /^\s*(sair|parar|descadastrar|remover|stop)\b/i;

function masterKey(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error('ENCRYPTION_MASTER_KEY not set');
  return key;
}

export async function afterInbound(
  tenantId: string,
  conversationId: string,
  messageId: string | null,
  opts: { skipBot?: boolean } = {},
): Promise<void> {
  const db = getTenantClient(tenantId);
  await classifyConversation(db, tenantId, conversationId);
  if (!messageId) return;

  const msg = await db.chatMessage.findFirst({
    where: { id: messageId, origin: 'CONTACT' },
    select: { id: true, textEncrypted: true, ad: true, at: true },
  });
  if (!msg) return;

  let text = '';
  try {
    text = msg.textEncrypted ? decrypt(msg.textEncrypted, masterKey(), tenantId) : '';
  } catch {
    text = '';
  }

  // "SAIR": transmissões e automações param de mandar para esse negócio.
  if (OPT_OUT.test(text)) {
    const conv = await db.conversation.findFirst({ where: { id: conversationId }, select: { leadId: true, patientId: true } });
    if (conv?.leadId) await db.lead.updateMany({ where: { id: conv.leadId }, data: { whatsappOptOut: true } });
    if (conv?.patientId) await db.patient.updateMany({ where: { id: conv.patientId }, data: { whatsappOptOut: true } });
    await db.conversation.updateMany({
      where: { id: conversationId },
      data: { botFlowId: null, botStepId: null, botStartedAt: null, botMisses: 0, botWakeAt: null },
    });
    return;
  }

  // Primeira mensagem deste número = a mais antiga do contato (numa rajada, o
  // webhook de cada uma conta diferente; a mais antiga é uma só).
  const conv = await db.conversation.findFirst({ where: { id: conversationId }, select: { status: true } });
  const primeiraMsg = await db.chatMessage.findFirst({
    where: { conversationId, origin: 'CONTACT' },
    orderBy: [{ at: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, textEncrypted: true },
  });
  const first = primeiraMsg?.id === msg.id;
  const novo = first && conv?.status === 'INBOX';

  const prefs = readCrmPrefs((await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } }))?.settings);
  // De onde veio: anúncio (a Meta manda junto), o link do Google ou a frase do site na 1ª mensagem.
  const ad = readAd(msg.ad);
  const origem = originOf(ad, first ? text : '');
  // Lead criado aqui: as automações da etapa ficam para o fim, com tags e origem já no lead.
  let criado = null as string | null;

  const captar = async (texto: string) => {
    try {
      const c = await applyCapture(db, tenantId, conversationId, texto, { automations: false });
      if (c?.created) criado = c.leadId;
      return c;
    } catch (e) {
      console.error('[crm] captação falhou', e instanceof Error ? e.message : e);
      return null;
    }
  };

  if (conv?.status === 'INBOX' && prefs.autoLead) {
    // Número novo cai sozinho no funil, em Novo, como no Kommo. Numa rajada de
    // mensagens, só quem tira a conversa da Entrada cria o negócio.
    const { count } = await db.conversation.updateMany({ where: { id: conversationId, status: 'INBOX' }, data: { status: 'ACTIVE' } });
    if (count === 1) {
      // A captação lê a primeira mensagem do número, seja qual for a que chegou aqui.
      let textoPrimeira = '';
      try {
        textoPrimeira = primeiraMsg?.textEncrypted ? decrypt(primeiraMsg.textEncrypted, masterKey(), tenantId) : '';
      } catch {
        textoPrimeira = '';
      }
      const capturou = await captar(textoPrimeira);
      if (!capturou) {
        const origemPrimeira = origem ?? originOf(ad, textoPrimeira);
        const r = await acceptConversation(db, { tenantId, userId: null }, conversationId, {
          ...(origemPrimeira ? { source: origemPrimeira } : {}),
          automations: false,
        }).catch((e) => {
          console.error('[crm] lead automático falhou', e instanceof Error ? e.message : e);
          return null;
        });
        if (r?.ok) criado = r.leadId;
        // Não deu para criar: a conversa volta para a Entrada, para a equipe ver.
        else await db.conversation.updateMany({ where: { id: conversationId, status: 'ACTIVE', leadId: null }, data: { status: 'INBOX' } });
      }
    }
  } else if (first) {
    // Sem lead automático (ou conversa já ligada a paciente): a captação roda só na primeira mensagem.
    await captar(text);
  }

  // O negócio aberto (novo, da captação ou que já existia) ganha a origem e a tag.
  if (origem) {
    try {
      const c = await db.conversation.findFirst({
        where: { id: conversationId },
        select: { lead: { select: { id: true, wonAt: true, lostAt: true, deletedAt: true } } },
      });
      const lead = c?.lead && !c.lead.wonAt && !c.lead.lostAt && !c.lead.deletedAt ? c.lead : null;
      if (lead) {
        await applyOrigin(db, tenantId, lead.id, origem, ad);
        // O anúncio exato (id, campanha, assunto), gravado uma vez e nunca trocado pelo que a pessoa escreve.
        if (ad) await captureOrigin(db, tenantId, lead.id, msg.ad, msg.at);
        // Google: o código do clique, escrito na mensagem pronta do link de WhatsApp do Google.
        else if (origem === 'GOOGLE') await captureGoogleOrigin(db, tenantId, lead.id, text, msg.at);
      }
    } catch (e) {
      console.error('[crm] origem do anúncio falhou', e instanceof Error ? e.message : e);
    }
  }

  // Tags de procedimento: o que a pessoa escreveu vira tag do negócio aberto
  // (implante, clareamento, aparelho…). O texto do anúncio não entra: ele fala
  // de tudo ("implantes com carga imediata… prótese") e o assunto do anúncio já
  // fica na origem do lead (`crm/origin.ts`).
  if (prefs.autoTags) {
    try {
      const c = await db.conversation.findFirst({
        where: { id: conversationId },
        select: { lead: { select: { id: true, wonAt: true, lostAt: true, deletedAt: true } } },
      });
      const lead = c?.lead && !c.lead.wonAt && !c.lead.lostAt && !c.lead.deletedAt ? c.lead : null;
      if (lead) await applyProcedureTags(db, tenantId, lead.id, text);
    } catch (e) {
      console.error('[crm] tags de procedimento falharam', e instanceof Error ? e.message : e);
    }
  }

  // Agora sim as automações da etapa do lead novo: as condições de origem e tag já valem.
  if (criado) {
    const leadId: string = criado;
    try {
      const l = await db.lead.findFirst({ where: { id: leadId }, select: { stageId: true, stageEnteredAt: true } });
      if (l) await db.$transaction((tx) => queueStageAutomations(tx, tenantId, leadId, l.stageId, l.stageEnteredAt, 'created'));
    } catch (e) {
      console.error('[crm] automações do lead novo falharam', e instanceof Error ? e.message : e);
    }
  }

  // Alguém da equipe para atender: o responsável que já atendia, senão a
  // distribuição (rodízio ou menos ocupado), se a clínica ligou.
  try {
    await distributeConversation(tenantId, conversationId);
  } catch (e) {
    console.error('[crm] distribuição falhou', e instanceof Error ? e.message : e);
  }

  // Resposta pelos botões de um aviso da agenda: a agenda já tratou, o robô fica quieto.
  if (opts.skipBot) return;
  try {
    await runBotOnInbound(tenantId, conversationId, msg.id, new Date(), { newContact: novo });
  } catch (e) {
    console.error('[crm] robô falhou', e instanceof Error ? e.message : e);
  }
}
