import { after, NextResponse } from 'next/server';
import { prisma } from '@clinicaiq/db';
import { dispatchBirthdayMessage } from '@/lib/whatsapp';
import { clinicToday } from '@/lib/tz';
import { bearerMatches } from '@/lib/bearer';
import { clinicTemplatesEnabled } from '@/lib/feature-flags';
import { readonlyTenants } from '@/lib/tenant-standing';
import { birthdayCandidates } from '@/lib/birthday-candidates';
import { reportError } from '@/lib/observability';
import { sendReturnReminders } from '@/lib/return-reminders';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Falha fechada e só pelo cabeçalho — ver a nota em cron/reminders. */
function authorized(req: Request): boolean {
  return bearerMatches(req, process.env.CRON_SECRET);
}

/**
 * O parabéns do dia e, no tempo que sobra, os avisos de retorno por
 * procedimento. Um não derruba o outro.
 */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const today = clinicToday(); // yyyy-MM-dd in the clinic timezone
  const inicio = Date.now();
  const parabens = await birthdays(today, inicio).catch((error: unknown) => {
    after(reportError(error, { cron: 'aniversarios', etapa: 'parabens' }));
    return { tenants: 0, candidates: 0, sent: 0, failed: 1, late: 0 };
  });
  const retornos = await sendReturnReminders(today, inicio + 50_000).catch((error: unknown) => ({ sent: 0, failed: 1, late: 0, error }));
  if (retornos.failed > 0 || retornos.late > 0) {
    after(reportError(retornos.error ?? new Error('retornos: não deu tempo de mandar todos'), { cron: 'aniversarios', etapa: 'retornos', falhas: retornos.failed, enviados: retornos.sent, semTempo: retornos.late }));
  }
  return NextResponse.json({ ok: true, date: today, ...parabens, returns: { sent: retornos.sent, failed: retornos.failed, late: retornos.late } });
}

/**
 * O parabéns. Só entram clínicas com a API oficial ligada, a mensagem de
 * aniversário ligada e um texto de aniversário aprovado pela Meta.
 */
async function birthdays(today: string, inicio: number) {
  const aprovados = await prisma.messageTemplate.findMany({
    where: {
      purpose: 'BIRTHDAY',
      status: 'APPROVED',
      tenant: { whatsappSession: { notifyBirthday: true }, whatsappCloudAccount: { active: true } },
    },
    select: { tenantId: true },
    distinct: ['tenantId'],
  });
  const conectadas: { tenantId: string }[] = [];
  for (const t of aprovados) if (await clinicTemplatesEnabled(t.tenantId)) conectadas.push(t);
  // Clínica em só leitura (teste acabou sem plano, fatura vencida) não manda parabéns.
  const semPlano = await readonlyTenants(conectadas.map((t) => t.tenantId));
  const tenants = conectadas.filter((t) => !semPlano.has(t.tenantId));
  if (tenants.length === 0) {
    return { tenants: 0, candidates: 0, sent: 0, failed: 0, late: 0 };
  }

  const birthdayToday = await birthdayCandidates(
    tenants.map((t) => t.tenantId),
    today,
  );

  let sent = 0;
  let failed = 0;
  let late = 0;
  let primeiroErro: unknown = null;
  for (const patient of birthdayToday) {
    // A função tem 60 segundos: para antes, para a resposta sair com as contas certas.
    if (Date.now() - inicio > 40_000) {
      late++;
      continue;
    }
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
  if (late > 0) primeiroErro ??= new Error('parabéns: não deu tempo de mandar todos');
  // Um aviso só por rodada (não um por paciente), com o primeiro erro e as contas.
  if (failed > 0 || late > 0) {
    after(reportError(primeiroErro, { cron: 'aniversarios', etapa: 'envio', falhas: failed, enviados: sent, semTempo: late }));
  }

  return { tenants: tenants.length, candidates: birthdayToday.length, sent, failed, late };
}
