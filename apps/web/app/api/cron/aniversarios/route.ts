import { after, NextResponse } from 'next/server';
import { prisma } from '@clinicaiq/db';
import { dispatchBirthdayMessage } from '@/lib/whatsapp';
import { clinicToday } from '@/lib/tz';
import { bearerMatches } from '@/lib/bearer';
import { readonlyTenants } from '@/lib/tenant-standing';
import { birthdayCandidates } from '@/lib/birthday-candidates';
import { reportError } from '@/lib/observability';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Falha fechada e só pelo cabeçalho — ver a nota em cron/reminders. */
function authorized(req: Request): boolean {
  return bearerMatches(req, process.env.CRON_SECRET);
}

/**
 * Daily birthday job. Only clinics that paired their own WhatsApp line and
 * switched the automation on are considered — Meta would reject a non-
 * transactional greeting without an approved template.
 */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const today = clinicToday(); // yyyy-MM-dd in the clinic timezone

  const conectadas = await prisma.whatsAppSession.findMany({
    where: { status: 'CONNECTED', notifyBirthday: true },
    select: { tenantId: true },
  });
  // Clínica em só leitura (teste acabou sem plano, fatura vencida) não manda parabéns.
  const semPlano = await readonlyTenants(conectadas.map((t) => t.tenantId));
  const tenants = conectadas.filter((t) => !semPlano.has(t.tenantId));
  if (tenants.length === 0) {
    return NextResponse.json({ ok: true, date: today, tenants: 0, candidates: 0, sent: 0, failed: 0 });
  }

  const birthdayToday = await birthdayCandidates(
    tenants.map((t) => t.tenantId),
    today,
  );

  let sent = 0;
  let failed = 0;
  let primeiroErro: unknown = null;
  for (const patient of birthdayToday) {
    try {
      const res = await dispatchBirthdayMessage(patient.id);
      if (res.success) sent++;
      else {
        failed++;
        primeiroErro ??= new Error(`parabéns não enviado: ${res.error ?? 'sem motivo'}`);
      }
    } catch (err) {
      failed++;
      primeiroErro ??= err;
    }
  }
  // Um aviso só por rodada (não um por paciente), com o primeiro erro e as contas.
  if (failed > 0) {
    after(reportError(primeiroErro, { cron: 'aniversarios', etapa: 'envio', falhas: failed, enviados: sent }));
  }

  return NextResponse.json({
    ok: true,
    date: today,
    tenants: tenants.length,
    candidates: birthdayToday.length,
    sent,
    failed,
  });
}
