import 'server-only';

import { prisma } from '@clinicaiq/db';
import { cleanAngleLabel, isAngle, MAX_PHOTO_BYTES, PHOTO_TYPES } from './before-after';
import { contentMatchesType } from './file-sniff';
import { dateToDay, dayToDate } from './financeiro/dates';
import { deleteObject, isPatientUploadPath, objectHead } from './storage';

/**
 * Registrar uma foto do antes e depois. O computador da clínica e o celular (QR
 * code) passam por aqui, com as mesmas conferências.
 */
export const BEFORE_AFTER_FOLDER = 'Fotos antes e depois';

export const photoTypeOk = (type: unknown): boolean => (PHOTO_TYPES as readonly string[]).includes(String(type));

/** A pasta das fotos deste paciente, criada quando ainda não existe. */
export async function beforeAfterFolder(tenantId: string, patientId: string): Promise<string> {
  const f = await prisma.patientFolder.upsert({
    where: { tenantId_patientId_name: { tenantId, patientId, name: BEFORE_AFTER_FOLDER } },
    create: { tenantId, patientId, name: BEFORE_AFTER_FOLDER, clinical: true },
    update: {},
    select: { id: true },
  });
  return f.id;
}

/** O atendimento é deste paciente? E o procedimento é desta clínica? Devolve o dia da foto. */
export async function photoTarget(tenantId: string, patientId: string, appointmentId: string, procedureId: string | null): Promise<{ ok: true; day: string } | { ok: false; message: string }> {
  const a = await prisma.appointment.findFirst({ where: { id: appointmentId, tenantId, patientId, status: { notIn: ['CANCELLED', 'MISSED'] } }, select: { startTime: true } });
  if (!a) return { ok: false, message: 'Escolha o atendimento em que a foto foi tirada.' };
  if (procedureId && !(await prisma.procedure.count({ where: { id: procedureId, tenantId } }))) return { ok: false, message: 'Procedimento não encontrado.' };
  return { ok: true, day: dateToDay(a.startTime) };
}

export async function registerPhoto(p: {
  tenantId: string;
  patientId: string;
  appointmentId: string;
  procedureId: string | null;
  path: string;
  name: string;
  type: string;
  angle: string;
  angleLabel?: string | null;
  userId: string | null;
  description?: string;
}): Promise<{ ok: true; fileId: string } | { ok: false; message: string }> {
  const { tenantId, patientId } = p;
  if (!isPatientUploadPath(p.path, tenantId, patientId)) return { ok: false, message: 'Envio inválido.' };
  const recusa = async (message: string) => {
    await deleteObject(p.path).catch(() => undefined);
    return { ok: false as const, message };
  };
  if (!isAngle(p.angle)) return recusa('Escolha o ângulo da foto.');
  const angleLabel = p.angle === 'LIVRE' ? cleanAngleLabel(p.angleLabel) : null;
  if (p.angle === 'LIVRE' && !angleLabel) return recusa('Dê um nome à área da foto.');
  const alvo = await photoTarget(tenantId, patientId, p.appointmentId, p.procedureId);
  if (!alvo.ok) return recusa(alvo.message);
  const head = await objectHead(p.path);
  if (!head || head.size > MAX_PHOTO_BYTES || !photoTypeOk(p.type) || !contentMatchesType(p.type, head.head)) return recusa('O arquivo não é uma foto JPG ou PNG válida, ou passou de 10 MB.');
  const folderId = await beforeAfterFolder(tenantId, patientId);
  const fileId = await prisma.$transaction(async (tx) => {
    const f = await tx.patientFile.create({
      data: { tenantId, patientId, bucketPath: p.path, filename: (p.name || 'foto').slice(-120), mimeType: p.type, sizeBytes: head.size, folderId, appointmentId: p.appointmentId, clinical: true, description: p.description ?? null, createdById: p.userId },
      select: { id: true },
    });
    await tx.beforeAfterPhoto.create({ data: { tenantId, patientId, fileId: f.id, appointmentId: p.appointmentId, procedureId: p.procedureId, angle: p.angle, angleLabel, takenOn: dayToDate(alvo.day), createdById: p.userId } });
    await tx.auditLog.create({ data: { tenantId, userId: p.userId, action: 'CREATE', entity: 'PatientFile', entityId: f.id, metadata: { kind: 'BEFORE_AFTER' } } });
    return f.id;
  });
  return { ok: true, fileId };
}
