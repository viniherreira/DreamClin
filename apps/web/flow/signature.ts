import { createHmac, timingSafeEqual } from 'node:crypto';

/** `Flow-Signature: t=<unix>,v1=<hex>`, HMAC-SHA256 de "<t>.<corpo>". */
export const sign = (secret: string, t: number, body: string) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

export function verify(secret: string, header: string | null, body: string, now = Date.now()): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!match) return false;
  const t = Number(match[1]);
  if (Math.abs(now / 1000 - t) > 300) return false;
  const expected = Buffer.from(sign(secret, t, body).split('v1=')[1], 'hex');
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex'));
}
