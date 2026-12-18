'use server';

import { headers } from 'next/headers';
import { prisma } from '@clinicaiq/db';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { photoTypeOk, registerPhoto } from '@/lib/before-after-server';
import { contentMatchesType } from '@/lib/file-sniff';
import { deleteObject, isPatientUploadPath, objectHead, signUploadUrl, storageEnabled } from '@/lib/storage';

/**
 * "Enviar pelo celular" (`/enviar/[token]`): por 15 minutos, quem tem o link
 * (a recepção ou o paciente) sobe fotos e PDFs para a pasta escolhida daquele
 * paciente. Nada além disso: não lista nem mostra os arquivos que já existem.
 */

const tokenOk = (t: unknown): t is string => typeof t === 'string' && /^[\w-]{20,64}$/.test(t);
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_UPLOADS = 30;

/** O atendimento e o procedimento das fotos, quando o link é do antes e depois. */
function photoGoal(v: unknown): { appointmentId: string; procedureId: string | null } | null {
  const b = v as { appointmentId?: unknown; procedureId?: unknown } | null;
  return b && typeof b.appointmentId === 'string' ? { appointmentId: b.appointmentId, procedureId: typeof b.procedureId === 'string' ? b.procedureId : null } : null;
}

async function sessao(token: string) {
  if (!tokenOk(token)) return null;
  const s = await prisma.uploadSession.findUnique({ where: { token }, select: { id: true, tenantId: true, patientId: true, folderId: true, expiresAt: true, uploads: true, beforeAfter: true, createdById: true } });
  if (!s || s.expiresAt <= new Date() || s.uploads >= MAX_UPLOADS) return null;
  return s;
}

export async function getUploadSession(token: string) {
  if (!tokenOk(token)) return null;
  const s = await prisma.uploadSession.findUnique({ where: { token }, select: { tenantId: true, patientId: true, folderId: true, expiresAt: true, uploads: true, beforeAfter: true, tenant: { select: { name: true } } } });
  if (!s) return null;
  const [p, f] = await Promise.all([
    prisma.patient.findUnique({ where: { id: s.patientId }, select: { name: true, socialName: true } }),
    s.folderId ? prisma.patientFolder.findUnique({ where: { id: s.folderId }, select: { name: true } }) : null,
  ]);
  return {
    clinic: s.tenant.name,
    // Só o primeiro nome: o link pode estar na mão de outra pessoa.
    firstName: (p?.socialName || p?.name || '').split(' ')[0],
    folder: f?.name ?? 'Sem pasta',
    /** Link das fotos do antes e depois: o celular escolhe o ângulo. */
    beforeAfter: Boolean(photoGoal(s.beforeAfter)),
    expiresAt: s.expiresAt.toISOString(),
    open: s.expiresAt > new Date() && s.uploads < MAX_UPLOADS,
  };
}

export async function startPhoneUpload(token: string, input: { name: string; type: string; size: number }): Promise<{ ok: true; url: string; path: string } | { ok: false; message: string }> {
  const limite = await rateLimit(`enviar:${clientIp(await headers())}`, 60, 10 * 60 * 1000);
  if (!limite.ok) return { ok: false, message: 'Muitos envios seguidos. Espere um pouco.' };
  const s = await sessao(token);
  if (!s) return { ok: false, message: 'Este link não vale mais. Peça outro QR code à clínica.' };
  if (!storageEnabled()) return { ok: false, message: 'Envio indisponível agora.' };
  if (photoGoal(s.beforeAfter) && !photoTypeOk(input.type)) return { ok: false, message: 'Use uma foto JPG ou PNG.' };
  if (!ALLOWED.has(input.type)) return { ok: false, message: 'Envie foto (JPG, PNG, WEBP, HEIC) ou PDF.' };
  if (!(input.size > 0) || input.size > MAX_BYTES) return { ok: false, message: 'Arquivo muito grande (até 10 MB).' };
  const safe = (input.name ?? 'foto').replace(/[^\w.\-]+/g, '_').slice(-80) || 'foto';
  const path = `${s.tenantId}/${s.patientId}/${crypto.randomUUID()}-${safe}`;
  const url = await signUploadUrl(path);
  return url ? { ok: true, url, path } : { ok: false, message: 'Não foi possível preparar o envio.' };
}

export async function finishPhoneUpload(token: string, input: { path: string; name: string; type: string; angle?: string; angleLabel?: string | null }): Promise<{ ok: true } | { ok: false; message: string }> {
  const s = await sessao(token);
  if (!s) return { ok: false, message: 'Este link não vale mais.' };
  const destino = photoGoal(s.beforeAfter);
  if (destino) {
    const r = await registerPhoto({ ...destino, tenantId: s.tenantId, patientId: s.patientId, path: input.path, name: input.name, type: input.type, angle: input.angle ?? '', angleLabel: input.angleLabel, userId: s.createdById, description: 'Tirada pelo celular' });
    if (!r.ok) return r;
    await prisma.uploadSession.update({ where: { id: s.id, tenantId: s.tenantId }, data: { uploads: { increment: 1 } } });
    return { ok: true };
  }
  if (!isPatientUploadPath(input.path, s.tenantId, s.patientId)) return { ok: false, message: 'Envio inválido.' };
  const head = await objectHead(input.path);
  if (!head || head.size > MAX_BYTES || !ALLOWED.has(input.type) || !contentMatchesType(input.type, head.head)) {
    await deleteObject(input.path).catch(() => undefined);
    return { ok: false, message: 'O arquivo não é uma foto ou PDF válido.' };
  }
  const pasta = s.folderId ? await prisma.patientFolder.findFirst({ where: { id: s.folderId, tenantId: s.tenantId }, select: { clinical: true } }) : null;
  await prisma.$transaction([
    prisma.patientFile.create({
      data: {
        tenantId: s.tenantId,
        patientId: s.patientId,
        bucketPath: input.path,
        filename: (input.name ?? 'foto').slice(-120),
        mimeType: input.type,
        sizeBytes: head.size,
        folderId: s.folderId,
        clinical: pasta?.clinical ?? true,
        description: 'Enviado pelo celular',
      },
    }),
    prisma.uploadSession.update({ where: { id: s.id }, data: { uploads: { increment: 1 } } }),
  ]);
  return { ok: true };
}
