import { createHmac, timingSafeEqual } from 'node:crypto';
import { describeDeliveryError } from './cloud-api';

/**
 * O webhook da API oficial, lido como eventos simples. Função pura, testada por
 * tabela: o envelope da Meta é aninhado e cheio de campos opcionais.
 */

export type CloudKind = 'TEXT' | 'IMAGE' | 'AUDIO' | 'VIDEO' | 'DOCUMENT' | 'STICKER' | 'LOCATION' | 'CONTACT' | 'OTHER';

export interface CloudContent {
  kind: CloudKind;
  text: string | null;
  /** Id da mídia na Meta. */
  mediaRef?: string;
  mimeType?: string;
  /** Botão ou item de lista tocado (id que nós mandamos). */
  buttonId?: string;
  /** A pessoa chegou por um anúncio de clique para o WhatsApp (só na 1ª mensagem). */
  ad?: CloudAd;
  /** Id da mensagem nossa que a pessoa respondeu (o "responder" do WhatsApp, ou o botão). */
  contextId?: string;
}

/** O anúncio de onde veio a conversa (`referral` da Meta). */
export interface CloudAd {
  /** Id do anúncio (ou da publicação) na Meta. */
  sourceId: string | null;
  /** 'ad' ou 'post'. */
  sourceType: string | null;
  /** Link do anúncio: fb.me/… no Facebook, instagram.com/… no Instagram. */
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: 'image' | 'video' | null;
  /** Links da Meta para a imagem ou o vídeo; expiram depois de um tempo. */
  imageUrl: string | null;
  videoUrl: string | null;
  thumbnailUrl: string | null;
  /** Id do clique, para medir a conversão na Meta. */
  ctwaClid: string | null;
}

export type CloudEvent =
  | {
      kind: 'message';
      phoneNumberId: string;
      /** wa_id de quem escreveu. */
      from: string;
      contactName: string | null;
      id: string;
      at: Date;
      content: CloudContent;
    }
  | {
      /** Coexistência: escrito no app WhatsApp Business do celular da clínica. */
      kind: 'echo';
      phoneNumberId: string;
      to: string;
      id: string;
      at: Date;
      content: CloudContent;
    }
  | {
      kind: 'status';
      phoneNumberId: string;
      id: string;
      status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
      recipient: string;
      error: string | null;
      /** Código da Meta quando falhou (131050 = parou de receber marketing). */
      errorCode?: number;
    }
  | {
      /** A Meta aprovou, recusou ou pausou um modelo. Vem pela conta (WABA), sem número. */
      kind: 'template';
      wabaId: string;
      templateId: string;
      name: string | null;
      /** Como a Meta escreve: APPROVED, REJECTED, PENDING, PAUSED, DISABLED… */
      event: string;
      reason: string | null;
    };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const when = (ts: unknown) => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
};

const httpsUrl = (v: unknown): string | null => {
  const t = clean(v);
  return t && /^https:\/\//i.test(t) ? t.slice(0, 2000) : null;
};

/** O `referral` da mensagem (anúncio de clique para o WhatsApp), ou undefined. */
export function cloudAd(r: Any): CloudAd | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const cut = (v: unknown, n: number) => clean(v)?.slice(0, n) ?? null;
  const ad: CloudAd = {
    sourceId: cut(r.source_id, 100),
    sourceType: cut(r.source_type, 20),
    sourceUrl: httpsUrl(r.source_url),
    headline: cut(r.headline, 200),
    body: cut(r.body, 1000),
    mediaType: r.media_type === 'image' || r.media_type === 'video' ? r.media_type : null,
    imageUrl: httpsUrl(r.image_url),
    videoUrl: httpsUrl(r.video_url),
    thumbnailUrl: httpsUrl(r.thumbnail_url),
    ctwaClid: cut(r.ctwa_clid, 500),
  };
  return ad.sourceId || ad.sourceUrl || ad.headline || ad.body ? ad : undefined;
}

/** O conteúdo de uma mensagem da Meta. Null = não é conversa (reação, sistema…). */
export function cloudContent(m: Any): CloudContent | null {
  const c = baseContent(m);
  if (!c) return null;
  const ad = cloudAd(m?.referral);
  const contextId = clean(m?.context?.id) ?? undefined;
  return { ...c, ...(ad ? { ad } : {}), ...(contextId ? { contextId } : {}) };
}

function baseContent(m: Any): CloudContent | null {
  switch (m?.type) {
    case 'text':
      return clean(m.text?.body) ? { kind: 'TEXT', text: clean(m.text.body) } : null;
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return r ? { kind: 'TEXT', text: clean(r.title), buttonId: clean(r.id) ?? undefined } : null;
    }
    case 'button':
      // Botão de resposta rápida de um modelo.
      return { kind: 'TEXT', text: clean(m.button?.text), buttonId: clean(m.button?.payload) ?? undefined };
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker': {
      const media = m[m.type];
      return {
        kind: m.type.toUpperCase() as CloudKind,
        text: clean(media?.caption),
        mediaRef: clean(media?.id) ?? undefined,
        mimeType: clean(media?.mime_type) ?? undefined,
      };
    }
    case 'location':
      return { kind: 'LOCATION', text: clean(m.location?.name) ?? clean(m.location?.address) };
    case 'contacts':
      return { kind: 'CONTACT', text: clean(m.contacts?.[0]?.name?.formatted_name) };
    case 'reaction':
    case 'system':
    case 'ephemeral':
      return null;
    case 'unsupported':
    case 'order':
      return { kind: 'OTHER', text: null };
    default:
      return null;
  }
}

const STATUS: Record<string, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'> = {
  sent: 'SENT',
  delivered: 'DELIVERED',
  read: 'READ',
  failed: 'FAILED',
};

export function parseCloudWebhook(body: unknown): CloudEvent[] {
  const out: CloudEvent[] = [];
  const b = body as Any;
  if (b?.object !== 'whatsapp_business_account') return out;

  for (const entry of b.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const v = change?.value;
      if (change?.field === 'message_template_status_update') {
        const wabaId = clean(String(entry?.id ?? ''));
        const templateId = clean(String(v?.message_template_id ?? ''));
        const event = clean(v?.event);
        if (wabaId && templateId && event) {
          const reason = clean(v?.reason);
          out.push({ kind: 'template', wabaId, templateId, name: clean(v?.message_template_name), event, reason: reason === 'NONE' ? null : reason });
        }
        continue;
      }
      const phoneNumberId = clean(v?.metadata?.phone_number_id);
      if (!phoneNumberId) continue;

      if (change.field === 'messages') {
        const names = new Map<string, string>();
        for (const c of v.contacts ?? []) if (c?.wa_id && c?.profile?.name) names.set(c.wa_id, c.profile.name);

        for (const m of v.messages ?? []) {
          const content = cloudContent(m);
          if (!content || !m.id || !m.from) continue;
          out.push({ kind: 'message', phoneNumberId, from: String(m.from), contactName: names.get(m.from) ?? null, id: String(m.id), at: when(m.timestamp), content });
        }
        for (const s of v.statuses ?? []) {
          const status = STATUS[s?.status];
          if (!status || !s.id) continue;
          out.push({
            kind: 'status',
            phoneNumberId,
            id: String(s.id),
            status,
            recipient: String(s.recipient_id ?? ''),
            error: describeDeliveryError(s.errors?.[0]),
            ...(typeof s.errors?.[0]?.code === 'number' ? { errorCode: s.errors[0].code } : {}),
          });
        }
      }

      if (change.field === 'smb_message_echoes') {
        for (const m of v.message_echoes ?? []) {
          const content = cloudContent(m);
          if (!content || !m.id || !m.to) continue;
          out.push({ kind: 'echo', phoneNumberId, to: String(m.to), id: String(m.id), at: when(m.timestamp), content });
        }
      }
    }
  }
  return out;
}

/** Confere `X-Hub-Signature-256` (HMAC-SHA256 do corpo cru com o segredo do app). */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string | undefined): boolean {
  // A chave colada no painel da hospedagem às vezes vem com espaço ou quebra de linha.
  const secret = appSecret?.trim();
  if (!secret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}
