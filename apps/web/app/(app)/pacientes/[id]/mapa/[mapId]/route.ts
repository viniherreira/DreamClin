import { NextResponse } from 'next/server';
import { renderApplicationMapPdf } from '@clinicaiq/pdf';
import { pointColors, pointDetail, quantityText, usageByLot, VIEW_KEYS, VIEWS } from '@/lib/aesthetic';
import { figureOf } from '@/lib/aesthetic-figures';
import { aestheticGate, mapPoint, POINT_SELECT } from '@/lib/aesthetic-server';
import { loadClinicInfo } from '@/lib/documents';
import { instantDateBR, instantDateTimeBR, wallDateBR } from '@/lib/tz';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Mapa de aplicação em PDF. Segue o acesso ao prontuário e fica na auditoria. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; mapId: string }> }) {
  const gate = await aestheticGate('mapa_aplicacao', false);
  if (!gate.ok) return new NextResponse(gate.message, { status: 403 });
  const { db, tenantId, userId } = gate.ctx;
  const { id, mapId } = await params;
  const mapa = await db.applicationMap.findFirst({
    where: { id: mapId, patientId: id },
    include: { patient: { select: { name: true, controlNumber: true } }, points: { where: { tenantId }, orderBy: { order: 'asc' }, select: POINT_SELECT } },
  });
  if (!mapa) return new NextResponse('Mapa não encontrado.', { status: 404 });
  const [profissional, atendimento] = await Promise.all([
    mapa.professionalId ? db.professional.findFirst({ where: { id: mapa.professionalId }, select: { name: true, registration: true } }) : null,
    mapa.appointmentId ? db.appointment.findFirst({ where: { id: mapa.appointmentId }, select: { startTime: true } }) : null,
  ]);

  const pontos = mapa.points.map(mapPoint);
  const cores = pointColors(pontos);
  const bytes = await renderApplicationMapPdf({
    clinic: await loadClinicInfo(tenantId),
    title: mapa.title,
    patient: mapa.patient.name,
    patientCode: `Nº ${mapa.patient.controlNumber}`,
    date: atendimento ? wallDateBR(atendimento.startTime) : instantDateBR(mapa.concludedAt ?? mapa.createdAt),
    draft: mapa.status !== 'DONE',
    professional: profissional ? { name: profissional.name, registration: profissional.registration ?? undefined } : undefined,
    views: VIEW_KEYS.filter((v) => pontos.some((p) => p.view === v)).map((v) => ({
      label: VIEWS[v],
      ...figureOf(v),
      points: pontos.flatMap((p, i) => (p.view === v ? [{ n: i + 1, x: p.x, y: p.y, radius: p.shape === 'AREA' ? (p.radius ?? 80) : null, color: cores[i] }] : [])),
    })),
    points: pontos.map((p, i) => ({
      n: i + 1,
      color: cores[i],
      region: p.region ?? '',
      product: p.productName,
      lot: p.lotNumber ?? '',
      quantity: quantityText(p.quantity, p.unit),
      detail: [pointDetail(p), p.note].filter(Boolean).join('. '),
    })),
    totals: usageByLot(pontos).map((u) => ({ product: u.productName, lot: u.lotNumber ?? '-', quantity: quantityText(u.quantity, u.unit) })),
    notes: mapa.notes ?? undefined,
    issuedAt: instantDateTimeBR(new Date()),
  });
  await db.auditLog.create({ data: { tenantId, userId, action: 'APPLICATION_MAP_PRINTED', entity: 'ApplicationMap', entityId: mapa.id } });
  return new NextResponse(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="mapa-${mapa.patient.controlNumber}.pdf"`, 'Cache-Control': 'private, no-store' },
  });
}
