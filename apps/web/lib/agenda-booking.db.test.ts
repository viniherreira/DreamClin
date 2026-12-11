import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const envFile = resolve(__dirname, '..', '.env.local');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

describe.skipIf(!process.env.DATABASE_URL)('conferências de horário (banco)', async () => {
  const { prisma } = await import('@clinicaiq/db');
  const { findBlocked, findConflict } = await import('./agenda-booking');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clinica = await prisma.tenant.create({
    data: { clerkOrgId: `horarios_${suffix}`, name: 'Horários', slug: `horarios-${suffix}` },
  });
  const tenantId = clinica.id;
  const pro = await prisma.professional.create({ data: { tenantId, name: 'Pro' } });
  const paciente = await prisma.patient.create({
    data: { tenantId, name: 'Pessoa', controlNumber: 1, phoneEncrypted: 'x' },
  });
  const at = (hhmm: string) => new Date(`2099-01-05T${hhmm}:00.000Z`);
  const marcar = (de: string, ate: string, status: 'SCHEDULED' | 'CANCELLED' | 'MISSED' = 'SCHEDULED') =>
    prisma.appointment.create({
      data: { tenantId, patientId: paciente.id, professionalId: pro.id, startTime: at(de), endTime: at(ate), status },
    });
  const marcado = await marcar('09:00', '09:30');
  await marcar('10:00', '10:30', 'CANCELLED');
  await marcar('10:30', '11:00', 'MISSED');
  await prisma.blockedSlot.create({
    data: { tenantId, professionalId: pro.id, startTime: at('11:00'), endTime: at('12:00'), reason: 'curso' },
  });

  afterAll(async () => {
    await prisma.blockedSlot.deleteMany({ where: { tenantId } });
    await prisma.appointment.deleteMany({ where: { tenantId } });
    await prisma.patient.deleteMany({ where: { tenantId } });
    await prisma.professional.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
  });

  const conflito = (de: string, ate: string, ignorar?: string) =>
    findConflict(prisma, tenantId, pro.id, at(de), at(ate), ignorar);

  it('acha o agendamento que se sobrepõe, e só ele', async () => {
    expect((await conflito('09:15', '09:45'))?.id).toBe(marcado.id);
    expect((await conflito('09:15', '09:45'))?.patient.name).toBe('Pessoa');
    expect(await conflito('09:30', '10:00')).toBeNull();
    expect(await conflito('09:15', '09:45', marcado.id)).toBeNull();
  });

  it('cancelado e faltou não ocupam o horário', async () => {
    expect(await conflito('10:00', '11:00')).toBeNull();
  });

  it('acha o horário bloqueado e não olha outra clínica', async () => {
    expect((await findBlocked(prisma, tenantId, pro.id, at('11:30'), at('12:30')))?.reason).toBe('curso');
    expect(await findBlocked(prisma, 'outra', pro.id, at('11:30'), at('12:30'))).toBeNull();
    expect(await findConflict(prisma, 'outra', pro.id, at('09:00'), at('09:30'))).toBeNull();
  });
});
