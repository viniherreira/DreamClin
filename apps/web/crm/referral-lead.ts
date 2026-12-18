import 'server-only';

import { getTenantClient } from '@clinicaiq/db';
import { findOpenLeadByPhone, findPatientByPhone } from './duplicates';
import { createLead } from './leads';

/**
 * Quem entrou pelo link de indicação e deixou o contato vira lead, com quem
 * indicou guardado. Quem já tem negócio aberto não ganha outro, e quem já é
 * paciente não conta como indicação. Devolve `false` quando o funil não aceitou.
 */
export async function createReferralLead(tenantId: string, referrerId: string, input: { name: string; phone: string }): Promise<boolean> {
  const db = getTenantClient(tenantId);
  const aberto = await findOpenLeadByPhone(db, tenantId, input.phone);
  if (aberto) return true;
  const paciente = await findPatientByPhone(db, tenantId, input.phone);
  const r = await createLead(db, { tenantId, userId: null }, { name: paciente?.name ?? input.name, phone: input.phone, source: 'INDICACAO', patientId: paciente?.id ?? null, assignedToId: null });
  if (!r.ok) return false;
  if (paciente) return true;
  await db.referral.create({ data: { tenantId, referrerId, leadId: r.leadId, source: 'LINK' } });
  return true;
}
