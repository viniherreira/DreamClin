import { normalize } from './bot-engine';

/**
 * O link de WhatsApp dos anúncios do Google (/whatsapp/<endereço da clínica>),
 * sem banco: o código curto do clique, a mensagem pronta que leva o código,
 * a leitura do código na primeira mensagem e o link do WhatsApp. O banco fica
 * em `google-link.ts`; testado em `google-link-rules.test.ts`.
 *
 * A Meta manda o anúncio junto com a mensagem; o Google não manda nada. Por
 * isso o clique ganha um código ("G-7K2PQ") que vai escrito na mensagem: quando
 * ela chega, o código diz de qual campanha e anúncio a pessoa veio.
 */

/** Sem 0/O, 1/I/L: o código é lido e às vezes redigitado. */
const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

/** Um código novo, a partir de bytes aleatórios. */
export function clickCode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += LETRAS[(bytes[i] ?? 0) % LETRAS.length];
  return s;
}

const CODIGO = new RegExp(`(?:^|[^A-Z0-9])G-([${LETRAS}]{${CODE_LENGTH}})(?![A-Z0-9])`, 'i');

/** O código do clique escrito na mensagem ("… (cód. G-7K2PQ)"), ou nulo. */
export function codeInText(text: string): string | null {
  const m = CODIGO.exec(text ?? '');
  return m ? m[1]!.toUpperCase() : null;
}

/** "Vim pelo Google", "vi o anúncio no Google"… (a mensagem pronta sem o código, ou o botão do site da clínica). */
const PELO_GOOGLE = /(^| )(pelo|do|no|via) google( |$)/;
export const saysGoogle = (text: string) => PELO_GOOGLE.test(normalize(text ?? ''));

/** A mensagem que já vem escrita no WhatsApp. Com o código quando o clique foi guardado. */
export function googleMessage(code: string | null): string {
  const base = 'Olá! Vi o anúncio no Google e quero saber mais.';
  return code ? `${base} (cód. G-${code})` : base;
}

export interface ClickParams {
  gclid: string | null;
  campaignId: string | null;
  adId: string | null;
}

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
const id = (v: string | string[] | undefined) => {
  const t = um(v);
  return /^\d{1,25}$/.test(t) ? t : null;
};

/**
 * O que o Google põe no link: `gclid` (marcação automática) e, com o sufixo
 * `campanha={campaignid}&anuncio={creative}` na conta, a campanha e o anúncio.
 * Aceita também os nomes curtos e os do próprio Google.
 */
export function readClickParams(sp: Record<string, string | string[] | undefined>): ClickParams {
  const g = um(sp.gclid);
  return {
    gclid: /^[\w-]{10,250}$/.test(g) ? g : null,
    campaignId: id(sp.campanha) ?? id(sp.c) ?? id(sp.campaignid),
    adId: id(sp.anuncio) ?? id(sp.a) ?? id(sp.creative),
  };
}

/** Veio mesmo de um anúncio (vale guardar o clique)? */
export const isAdClick = (p: ClickParams) => Boolean(p.gclid || p.campaignId || p.adId);

/**
 * O link do WhatsApp para o número da clínica, com a mensagem pronta. O número
 * vem da Meta ("+55 11 98765-4321"); sem o 55, o Brasil entra na frente.
 */
export function whatsappUrl(displayPhone: string | null | undefined, text: string): string | null {
  let n = (displayPhone ?? '').replace(/\D/g, '');
  if (n.length === 10 || n.length === 11) n = `55${n}`;
  if (n.length < 12 || n.length > 15) return null;
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

/** O sufixo que a clínica cola no Google Ads (Configurações da conta › Sufixo do URL final). */
export const GOOGLE_URL_SUFFIX = 'campanha={campaignid}&anuncio={creative}';
