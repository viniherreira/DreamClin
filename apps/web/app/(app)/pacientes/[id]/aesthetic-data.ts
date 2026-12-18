import 'server-only';

import { getTenantClient } from '@clinicaiq/db';
import { POINT_SELECT, mapPoint } from '@/lib/aesthetic-server';
import { readContraindications, type Contraindications, type MapPoint } from '@/lib/aesthetic';
import { clinicToday, instantDateBR, wallClockTime, wallDateBR } from '@/lib/tz';
import { loadProducts } from '../../produtos/data';

export interface AssessmentRow {
  id: string;
  at: string;
  professional: string | null;
  complaint: string | null;
  goal: string | null;
  phototype: number | null;
  skinType: string | null;
  glogau: number | null;
  areas: string[];
  contraindications: Contraindications;
  notes: string | null;
}

export interface MapRow {
  id: string;
  title: string;
  status: 'DRAFT' | 'DONE';
  /** Dia do atendimento, ou da criação quando ainda não foi escolhido. */
  date: string;
  appointmentId: string | null;
  professionalId: string | null;
  professional: string | null;
  notes: string | null;
  points: MapPoint[];
}

export interface AestheticData {
  assessments: AssessmentRow[];
  maps: MapRow[];
  /** Os atendimentos a que um mapa pode pertencer. */
  appointments: { id: string; label: string; professionalId: string }[];
  /** Só lotes que podem ser aplicados hoje. Saldo em centésimos. */
  lots: { id: string; number: string; product: string; unit: string; balance: number; lastDay: string }[];
  /** Há produto cadastrado (muda o texto de quando não há lote). */
  hasProducts: boolean;
}

/** A ficha de avaliação e os mapas do paciente. Só chamar para quem vê o prontuário. */
export async function loadAesthetic(tenantId: string, patientId: string): Promise<AestheticData> {
  const db = getTenantClient(tenantId);
  const [assessments, maps, appointments, professionals, products] = await Promise.all([
    db.aestheticAssessment.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    db.applicationMap.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 60, include: { points: { where: { tenantId }, orderBy: { order: 'asc' }, select: POINT_SELECT } } }),
    db.appointment.findMany({
      where: { patientId },
      orderBy: { startTime: 'desc' },
      take: 80,
      select: { id: true, startTime: true, status: true, professionalId: true, professional: { select: { name: true } }, procedure: { select: { name: true } } },
    }),
    db.professional.findMany({ select: { id: true, name: true } }),
    loadProducts(db, clinicToday()),
  ]);
  const nome = (id: string | null) => professionals.find((p) => p.id === id)?.name ?? null;
  const inicio = new Map(appointments.map((a) => [a.id, a.startTime]));
  return {
    assessments: assessments.map((a) => ({
      id: a.id,
      at: instantDateBR(a.createdAt),
      professional: nome(a.professionalId),
      complaint: a.complaint,
      goal: a.goal,
      phototype: a.phototype,
      skinType: a.skinType,
      glogau: a.glogau,
      areas: a.areas,
      contraindications: readContraindications(a.contraindications),
      notes: a.notes,
    })),
    maps: maps.map((m) => {
      const ap = m.appointmentId ? inicio.get(m.appointmentId) : undefined;
      return {
        id: m.id,
        title: m.title,
        status: m.status === 'DONE' ? ('DONE' as const) : ('DRAFT' as const),
        date: ap ? wallDateBR(ap) : instantDateBR(m.concludedAt ?? m.createdAt),
        appointmentId: m.appointmentId,
        professionalId: m.professionalId,
        professional: nome(m.professionalId),
        notes: m.notes,
        points: m.points.map(mapPoint),
      };
    }),
    appointments: appointments
      .filter((a) => a.status !== 'CANCELLED' && a.status !== 'MISSED')
      .map((a) => ({
        id: a.id,
        label: [`${wallDateBR(a.startTime)} ${wallClockTime(a.startTime)}`, a.procedure?.name, a.professional.name].filter(Boolean).join(' · '),
        professionalId: a.professionalId,
      })),
    lots: products
      .filter((p) => p.active)
      .flatMap((p) => p.lots.filter((l) => l.state === 'OK' || l.state === 'EXPIRING').map((l) => ({ id: l.id, number: l.number, product: p.name, unit: p.unit, balance: l.balance, lastDay: l.lastDay }))),
    hasProducts: products.length > 0,
  };
}
