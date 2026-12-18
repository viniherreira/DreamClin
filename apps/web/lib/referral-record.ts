import { getTenantClient } from '@clinicaiq/db';

/**
 * Guardar quem indicou: pelo cadastro do paciente e pelo lead que virou
 * paciente. Separado do `referrals-server.ts` porque o CRM importa isto, e não
 * precisa trazer junto a sessão de quem está logado.
 */

/**
 * Deixa a indicação igual ao que está no cadastro do paciente. Roda depois de
 * criar e de editar; nunca derruba o cadastro. Uma indicação já recompensada
 * não muda mais.
 */
export async function recordReferral(tenantId: string, patientId: string, userId: string | null): Promise<void> {
  try {
    const db = getTenantClient(tenantId);
    const [p, atual] = await Promise.all([
      db.patient.findFirst({ where: { id: patientId }, select: { referredById: true, referredBy: true } }),
      db.referral.findFirst({ where: { patientId }, select: { id: true, stage: true, cancelledAt: true } }),
    ]);
    if (!p || atual?.stage === 'REWARDED') return;
    const nome = p.referredBy?.trim() || null;
    if (!p.referredById && !nome) {
      if (atual && !atual.cancelledAt) await db.referral.update({ where: { id: atual.id }, data: { cancelledAt: new Date() } });
      return;
    }
    const quem = { referrerId: p.referredById, referrerName: p.referredById ? null : nome, cancelledAt: null };
    if (atual) await db.referral.update({ where: { id: atual.id }, data: quem });
    else await db.referral.create({ data: { ...quem, tenantId, patientId, createdById: userId } });
  } catch (error) {
    console.error('[indicacao] guardar quem indicou falhou', { tenantId, message: error instanceof Error ? error.message : 'erro desconhecido' });
  }
}

/**
 * O lead que chegou pelo link virou paciente: a indicação e o "Indicado por"
 * passam para a ficha. Quem já era paciente antes do link, quem se indicou e
 * quem já tem outra indicação ficam de fora. O CRM chama; nunca lança.
 */
export async function adoptLeadReferral(tenantId: string, leadId: string, patientId: string): Promise<void> {
  try {
    const db = getTenantClient(tenantId);
    const r = await db.referral.findFirst({ where: { leadId, patientId: null, cancelledAt: null }, select: { id: true, referrerId: true, referrerName: true, createdAt: true, thankedAt: true } });
    if (!r) return;
    const [p, outra] = await Promise.all([
      db.patient.findFirst({ where: { id: patientId, deletedAt: null }, select: { createdAt: true, referredById: true, referredBy: true } }),
      db.referral.findFirst({ where: { patientId }, select: { id: true, referrerId: true } }),
    ]);
    if (!p) return;
    if (outra || r.referrerId === patientId || p.createdAt < r.createdAt) {
      // O cadastro acabou de gravar a mesma indicação: fica uma só, com a data e a origem do link.
      const mesma = outra && outra.referrerId === r.referrerId && p.createdAt >= r.createdAt;
      await db.$transaction([
        db.referral.update({ where: { id: r.id }, data: { cancelledAt: new Date() } }),
        ...(mesma ? [db.referral.update({ where: { id: outra.id }, data: { source: 'LINK', createdAt: r.createdAt, thankedAt: r.thankedAt } })] : []),
      ]);
      return;
    }
    await db.$transaction([
      db.referral.update({ where: { id: r.id }, data: { patientId } }),
      ...(p.referredById || p.referredBy ? [] : [db.patient.update({ where: { id: patientId }, data: { referredById: r.referrerId, referredBy: r.referrerId ? null : r.referrerName } })]),
    ]);
  } catch (error) {
    console.error('[indicacao] passar o lead para o paciente falhou', { tenantId, message: error instanceof Error ? error.message : 'erro desconhecido' });
  }
}
