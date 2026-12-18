'use server';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { isValidPhone } from '@/crm/phone';
import { createReferralLead } from '@/crm/referral-lead';
import { runDueAutomations } from '@/crm/stage-automations';
import { canWriteTenant, getTenantModules } from '@/lib/access';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { linkOwner } from '@/lib/referrals-server';
import { z } from '@/lib/zod';

const schema = z.object({
  token: z.string().max(100),
  name: z.string().trim().min(2, 'Escreva o seu nome.').max(80),
  phone: z.string().max(20).refine(isValidPhone, 'Confira o WhatsApp, com DDD.'),
  consent: z.literal(true, { error: 'Marque que concorda com o contato da clínica.' }),
  // Robôs preenchem tudo; gente não vê este campo.
  website: z.string().max(0).optional(),
});

/** Teto por clínica por dia: a página é pública. */
const DAILY_CAP = 100;

/** Quem recebeu o link deixa o contato e a clínica chama. Só em clínica com o CRM. */
export async function leaveContact(input: z.input<typeof schema>): Promise<{ ok: true } | { ok: false; message: string }> {
  const ip = clientIp(await headers());
  const [minuto, hora] = await Promise.all([rateLimit(`indicacao:${ip}`, 5, 60_000), rateLimit(`indicacao-h:${ip}`, 20, 3_600_000)]);
  if (!minuto.ok || !hora.ok) return { ok: false, message: 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.' };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Confira os dados.' };
  const d = parsed.data;
  const dono = await linkOwner(d.token);
  const fechado = { ok: false as const, message: 'Este link não está valendo agora. Fale direto com a clínica.' };
  if (!dono || !(await canWriteTenant(dono.tenantId)) || !(await getTenantModules(dono.tenantId)).crm) return fechado;
  const { tenantId } = dono;
  if (!(await rateLimit(`indicacao-clinica:${tenantId}`, DAILY_CAP, 86_400_000)).ok) return fechado;
  if (!(await createReferralLead(tenantId, dono.referrerId, d))) return fechado;
  after(() => runDueAutomations(new Date(), { tenantId }));
  return { ok: true };
}
