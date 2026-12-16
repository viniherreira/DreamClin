'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { prisma } from '@clinicaiq/db';
import { aestheticGate } from '@/lib/aesthetic-server';
import { CONSENT_KINDS, consentDocument, consentState, MAX_PHOTO_BYTES, type ConsentKind } from '@/lib/before-after';
import { beforeAfterFolder, photoTarget, photoTypeOk, registerPhoto } from '@/lib/before-after-server';
import { siteUrl } from '@/lib/company';
import { newToken } from '@/lib/patient-docs';
import { recordPatientEvent } from '@/lib/patient-timeline';
import { LINK_TTL_MS } from '@/lib/signature';
import { signUploadUrl, storageEnabled } from '@/lib/storage';

/**
 * Antes e depois (clínica de estética): fotos por ângulo e autorizações de uso
 * de imagem. Dado de saúde: só quem vê o prontuário.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const no = (message: string) => ({ ok: false as const, message });

async function open(patientId: string) {
  const g = await aestheticGate('antes_depois');
  if (!g.ok) return g;
  const p = await g.ctx.db.patient.findFirst({ where: { id: patientId, deletedAt: null }, select: { name: true } });
  return p ? { ok: true as const, ...g.ctx, patientName: p.name } : no('Paciente não encontrado.');
}

export async function startPhotoUpload(patientId: string, input: { name: string; type: string; size: number }): Promise<Result<{ url: string; path: string }>> {
  const c = await open(patientId);
  if (!c.ok) return c;
  if (!storageEnabled()) return no('O armazenamento de arquivos não está ligado.');
  if (!photoTypeOk(input.type)) return no('Use uma foto JPG ou PNG.');
  if (!(input.size > 0) || input.size > MAX_PHOTO_BYTES) return no('Foto muito grande (até 10 MB).');
  const safe = (input.name ?? 'foto').replace(/[^\w.\-]+/g, '_').slice(-80) || 'foto';
  const path = `${c.tenantId}/${patientId}/${crypto.randomUUID()}-${safe}`;
  const url = await signUploadUrl(path);
  return url ? { ok: true, url, path } : no('Não foi possível preparar o envio. Tente de novo.');
}

export async function finishPhotoUpload(patientId: string, input: { path: string; name: string; type: string; appointmentId: string; procedureId: string | null; angle: string; angleLabel?: string | null }): Promise<Result> {
  const c = await open(patientId);
  if (!c.ok) return c;
  const r = await registerPhoto({ ...input, tenantId: c.tenantId, patientId, userId: c.userId });
  if (!r.ok) return r;
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

/** QR code para tirar as fotos com o celular: 15 minutos, só este paciente e este atendimento. */
export async function createPhotoSession(patientId: string, appointmentId: string, procedureId: string | null): Promise<Result<{ url: string }>> {
  const c = await open(patientId);
  if (!c.ok) return c;
  if (!storageEnabled()) return no('O armazenamento de arquivos não está ligado.');
  const alvo = await photoTarget(c.tenantId, patientId, appointmentId, procedureId);
  if (!alvo.ok) return alvo;
  const token = newToken();
  await prisma.uploadSession.create({
    data: { tenantId: c.tenantId, patientId, folderId: await beforeAfterFolder(c.tenantId, patientId), token, expiresAt: new Date(Date.now() + LINK_TTL_MS.upload), createdById: c.userId, beforeAfter: { appointmentId, procedureId } },
  });
  return { ok: true, url: `${siteUrl()}/enviar/${token}` };
}

/**
 * Pede a autorização: cria o documento e o link de assinatura. Se já existe um
 * documento esperando, só sai um link novo para o mesmo texto.
 */
export async function requestImageConsent(patientId: string, kind: ConsentKind): Promise<Result<{ url: string }>> {
  const c = await open(patientId);
  if (!c.ok) return c;
  if (!CONSENT_KINDS.includes(kind)) return no('Autorização desconhecida.');
  const atual = await c.db.imageConsent.findFirst({ where: { patientId, kind }, orderBy: { createdAt: 'desc' }, select: { documentId: true, revokedAt: true, document: { select: { signatures: { where: { tenantId: c.tenantId }, select: { status: true, expiresAt: true } } } } } });
  const estado = consentState(atual ? { revokedAt: atual.revokedAt, signatures: atual.document.signatures } : null);
  if (estado === 'SIGNED') return no('O paciente já assinou esta autorização.');
  const token = newToken();
  await prisma.$transaction(async (tx) => {
    let documentId = atual && estado !== 'REVOKED' && estado !== 'REFUSED' ? atual.documentId : null;
    if (!documentId) {
      const clinica = await tx.tenant.findUniqueOrThrow({ where: { id: c.tenantId }, select: { name: true } });
      const d = await tx.patientDocument.create({ data: { tenantId: c.tenantId, patientId, kind: 'CONSENT', ...consentDocument(kind, { patient: c.patientName, clinic: clinica.name }), clinical: false, createdById: c.userId }, select: { id: true } });
      await tx.imageConsent.create({ data: { tenantId: c.tenantId, patientId, kind, documentId: d.id, createdById: c.userId } });
      documentId = d.id;
    }
    await tx.signatureRequest.create({ data: { tenantId: c.tenantId, patientId, documentId, token, expiresAt: new Date(Date.now() + LINK_TTL_MS.signature), createdById: c.userId } });
    await tx.auditLog.create({ data: { tenantId: c.tenantId, userId: c.userId, action: 'IMAGE_CONSENT_REQUESTED', entity: 'PatientDocument', entityId: documentId, metadata: { kind } } });
  });
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true, url: `${siteUrl()}/assinar/${token}` };
}

/** O paciente retirou a autorização. Vale na hora; para voltar, precisa de outra assinatura. */
export async function revokeImageConsent(patientId: string, consentId: string): Promise<Result> {
  const c = await open(patientId);
  if (!c.ok) return c;
  const r = await c.db.imageConsent.updateMany({ where: { id: consentId, patientId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: c.userId } });
  if (!r.count) return no('Esta autorização já foi retirada. Atualize a página.');
  await c.db.auditLog.create({ data: { tenantId: c.tenantId, userId: c.userId, action: 'IMAGE_CONSENT_REVOKED', entity: 'ImageConsent', entityId: consentId } });
  after(() => recordPatientEvent(c.tenantId, patientId, 'document.revoked', 'Autorização de uso de imagem retirada', { actorId: c.userId }));
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}
