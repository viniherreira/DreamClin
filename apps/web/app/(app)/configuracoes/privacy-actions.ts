'use server';

import { prisma } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { can } from '@/lib/permissions';
import { readPrivacySettings, type PrivacySettings } from '@/lib/privacy-settings';
import { requireOwner } from './owner';

// ─── Privacidade ───────────────────────────────────────────────────────────────

export interface PrivacySummary {
  pacientes: number;
  aceitaramTratamento: number;
  autorizaramCampanha: number;
  excluidosMasNoBanco: number;
  /** A recepção vê o prontuário clínico (`lib/privacy-settings.ts`). */
  receptionSeesRecord: boolean;
}

export async function getPrivacySummary(): Promise<PrivacySummary> {
  const { tenantId, role } = await requireOwner();
  if (!can(role, 'privacidade')) {
    return { pacientes: 0, aceitaramTratamento: 0, autorizaramCampanha: 0, excluidosMasNoBanco: 0, receptionSeesRecord: false };
  }
  const [pacientes, aceitaramTratamento, autorizaramCampanha, excluidos, clinica] =
    await Promise.all([
      prisma.patient.count({ where: { tenantId, deletedAt: null } }),
      prisma.patient.count({ where: { tenantId, deletedAt: null, lgpdConsentAt: { not: null } } }),
      prisma.patient.count({
        where: { tenantId, deletedAt: null, marketingConsentAt: { not: null } },
      }),
      prisma.patient.count({ where: { tenantId, deletedAt: { not: null } } }),
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } }),
    ]);
  return {
    pacientes,
    aceitaramTratamento,
    autorizaramCampanha,
    excluidosMasNoBanco: excluidos,
    receptionSeesRecord: readPrivacySettings(clinica?.settings).receptionSeesRecord,
  };
}

/**
 * A clínica escolhe se a recepção vê o prontuário clínico. Só quem cuida da
 * privacidade (dono e administrador) muda, e a troca fica no registro.
 */
export async function savePrivacySettings(input: { receptionSeesRecord: boolean }): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireOwner();
  const bloqueio = (await writeBlocked(tenantId)) ?? (await capabilityBlocked(tenantId, 'privacidade'));
  if (bloqueio) return { ok: false, message: bloqueio };
  if (typeof input?.receptionSeesRecord !== 'boolean') return { ok: false, message: 'Escolha sim ou não.' };

  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const atual = t?.settings && typeof t.settings === 'object' ? (t.settings as Record<string, unknown>) : {};
  const privacy: PrivacySettings = { receptionSeesRecord: input.receptionSeesRecord };
  await prisma.tenant.update({ where: { id: tenantId }, data: { settings: { ...atual, privacy: { ...privacy } } } });
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: input.receptionSeesRecord ? 'RECEPTION_RECORD_ON' : 'RECEPTION_RECORD_OFF',
      entity: 'Tenant',
      entityId: tenantId,
    },
  });
  revalidatePath('/configuracoes');
  return { ok: true };
}

export interface AuditEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  createdAt: Date;
  userName: string | null;
}

/**
 * Últimas ações registradas. Existe porque 700 linhas de auditoria estavam sendo
 * gravadas e nenhuma tela as mostrava — auditoria que ninguém consegue ler não
 * serve nem para a clínica nem para uma eventual fiscalização.
 */
export async function listAudit(limit = 50): Promise<AuditEntry[]> {
  const { tenantId, role } = await requireOwner();
  // O registro diz quem fez o quê e quando. É a última coisa que alguém deveria
  // conseguir ler — ou apagar — sem responder pela clínica.
  if (!can(role, 'privacidade')) return [];
  const rows = await prisma.auditLog.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(limit, 200),
    select: {
      id: true,
      action: true,
      entity: true,
      entityId: true,
      createdAt: true,
      user: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    entity: r.entity,
    entityId: r.entityId,
    createdAt: r.createdAt,
    userName: r.user?.name ?? null,
  }));
}
