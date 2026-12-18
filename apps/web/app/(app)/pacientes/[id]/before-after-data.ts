import 'server-only';

import { getTenantClient } from '@clinicaiq/db';
import { consentState, CONSENT_KINDS, type Angle, type ConsentKind, type ConsentState, type PhotoRow } from '@/lib/before-after';
import { siteUrl } from '@/lib/company';
import { dateToDay } from '@/lib/financeiro/dates';
import { canSign } from '@/lib/signature';
import { signObject, storageEnabled } from '@/lib/storage';
import { clinicToday, wallDateBR } from '@/lib/tz';

export interface BeforeAfterPhotoRow extends PhotoRow {
  url: string | null;
}
export interface ConsentRow {
  kind: ConsentKind;
  id: string | null;
  state: ConsentState;
  signedAt: string | null;
  documentId: string | null;
  /** O link ainda aberto, para mandar de novo. */
  url: string | null;
}
export interface BeforeAfterData {
  storage: boolean;
  photos: BeforeAfterPhotoRow[];
  consents: ConsentRow[];
  /** Atendimentos até hoje, com os procedimentos de cada um. */
  appointments: { id: string; label: string; procedures: string[] }[];
  procedures: { id: string; name: string }[];
}

/** A última autorização de cada tipo, já com a situação. */
export async function loadConsents(tenantId: string, patientId: string): Promise<ConsentRow[]> {
  const rows = await getTenantClient(tenantId).imageConsent.findMany({
    where: { patientId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, kind: true, revokedAt: true, documentId: true, document: { select: { signatures: { where: { tenantId }, orderBy: { createdAt: 'desc' }, select: { status: true, expiresAt: true, signedAt: true, token: true } } } } },
  });
  return CONSENT_KINDS.map((kind) => {
    const c = rows.find((r) => r.kind === kind);
    const signatures = c?.document.signatures ?? [];
    const aberta = signatures.find((s) => canSign(s));
    return {
      kind,
      id: c?.id ?? null,
      state: consentState(c ? { revokedAt: c.revokedAt, signatures } : null),
      signedAt: signatures.find((s) => s.status === 'SIGNED')?.signedAt?.toISOString() ?? null,
      documentId: c?.documentId ?? null,
      url: c && !c.revokedAt && aberta ? `${siteUrl()}/assinar/${aberta.token}` : null,
    };
  });
}

/** Só chamar para quem vê o prontuário. */
export async function loadBeforeAfter(tenantId: string, patientId: string): Promise<BeforeAfterData> {
  const db = getTenantClient(tenantId);
  const [fotos, consents, atendimentos, procedures] = await Promise.all([
    db.beforeAfterPhoto.findMany({ where: { patientId }, orderBy: [{ takenOn: 'desc' }, { createdAt: 'desc' }], take: 150, include: { file: { select: { bucketPath: true } } } }),
    loadConsents(tenantId, patientId),
    db.appointment.findMany({
      where: { patientId, status: { notIn: ['CANCELLED', 'MISSED'] }, startTime: { lt: new Date(new Date(`${clinicToday()}T00:00:00.000Z`).getTime() + 86_400_000) } },
      orderBy: { startTime: 'desc' },
      take: 60,
      select: { id: true, startTime: true, procedureId: true, procedure: { select: { name: true } }, items: { where: { tenantId }, select: { procedureId: true } } },
    }),
    db.procedure.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const ligado = storageEnabled();
  return {
    storage: ligado,
    consents,
    photos: await Promise.all(
      fotos.map(async (f) => ({ id: f.id, fileId: f.fileId, angle: f.angle as Angle, angleLabel: f.angleLabel, takenOn: dateToDay(f.takenOn), procedureId: f.procedureId, url: ligado ? await signObject(f.file.bucketPath, 3600) : null })),
    ),
    appointments: atendimentos.map((a) => ({
      id: a.id,
      label: [wallDateBR(a.startTime), a.procedure?.name].filter(Boolean).join(' · '),
      procedures: [...new Set([a.procedureId, ...a.items.map((i) => i.procedureId)].filter((x): x is string => !!x))],
    })),
    procedures,
  };
}
