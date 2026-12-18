'use server';

import { revalidatePath } from 'next/cache';
import { getTenantClient } from '@clinicaiq/db';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { googleReviewEnabled } from '@/lib/feature-flags';
import { currentAccess } from '@/lib/guard';
import { inviteToReview } from '@/lib/review-invites-server';

/** "Pedir avaliação" na janela do agendamento. */
export async function askReviewAction(appointmentId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const acesso = await currentAccess();
  if (!acesso) return { ok: false, message: 'Entre de novo.' };
  const { tenantId, userId } = acesso;
  if (!(await googleReviewEnabled(tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'agenda'));
  if (bloqueio) return { ok: false, message: bloqueio };
  const r = await inviteToReview(tenantId, String(appointmentId), 'MANUAL', userId);
  if (r.ok) {
    await getTenantClient(tenantId).auditLog.create({ data: { tenantId, userId, action: 'REVIEW_INVITE_SENT', entity: 'Appointment', entityId: appointmentId } });
    revalidatePath('/agenda');
  }
  return r;
}
