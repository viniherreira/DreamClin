import 'server-only';

import { cache } from 'react';
import { redirect } from 'next/navigation';
import { prisma } from '@clinicaiq/db';
import { hasFeature, otherSegmentMessage, type Segment, type SegmentFeature } from './segment';

/** O tipo da clínica, lido uma vez por requisição. */
export const tenantSegment = cache(async (tenantId: string): Promise<Segment> => {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { segment: true } });
  return t?.segment ?? 'ODONTOLOGIA';
});

/** Para as gravações: a frase de recusa quando a função é do outro tipo, ou `null`. */
export async function segmentBlocked(tenantId: string, feature: SegmentFeature): Promise<string | null> {
  return hasFeature(await tenantSegment(tenantId), feature) ? null : otherSegmentMessage(feature);
}

/** Para as páginas: tela do outro tipo volta ao início, com o aviso. */
export async function requireSegmentFeature(tenantId: string, feature: SegmentFeature): Promise<void> {
  if (!hasFeature(await tenantSegment(tenantId), feature)) redirect(`/dashboard?outro-tipo=${feature}`);
}
