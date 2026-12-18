import 'server-only';
import { addDays, format, parseISO } from 'date-fns';
import { prisma } from '@clinicaiq/db';
import { WHATSAPP_TEMPLATES } from '@clinicaiq/whatsapp';
import { readReminderDays } from './agenda-options';
import { dispatchAppointmentMessage } from './whatsapp';
import { clinicToday } from './tz';
import { readonlyTenants } from './tenant-standing';
import { reminderStillValid, runWithinBudget } from './reminder-rules';

/** Marcada há menos que isto não recebe lembrete hoje: o aviso do agendamento acabou de sair. */
const JUST_BOOKED_MS = 12 * 60 * 60 * 1000;
/** "No dia": o cron roda de manhã (9h), então só as consultas a partir das 10h. */
const SAME_DAY_FROM = '10:00';

export interface ReminderRound {
  days: number;
  date: string;
  candidates: number;
  sent: number;
  failed: number;
  /** Ficaram para a próxima rodada porque o tempo do cron acabou. */
  deferred: number;
}

/** Linha "enviando" parada há mais que isto: a função caiu no meio, tenta de novo. */
export const STALE_PENDING_MS = 10 * 60 * 1000;
/** Quantos lembretes saem ao mesmo tempo (cada um espera a resposta da Meta). */
export const REMINDER_CONCURRENCY = 5;
/** Tempo para os lembretes quando quem chama não diz (o cron tem 60 segundos no total). */
const DEFAULT_BUDGET_MS = 45_000;
const PAGE = 200;

/**
 * Os lembretes que vencem hoje. Cada clínica escolhe os dias (1 semana, 3 dias,
 * 2 dias, 1 dia antes, no dia); quem nunca escolheu fica com 1 dia antes. Uma
 * rodada por dia escolhido, e cada consulta recebe cada lembrete uma vez só
 * (de novo só se foi remarcada depois do lembrete, ou se o envio anterior
 * ficou parado no meio). As rodadas mais próximas da consulta vão primeiro e,
 * dentro de cada uma, pela hora da consulta; tudo dentro do tempo do cron.
 * `tenantId` limita a uma clínica (o teste usa; o cron passa por todas).
 */
export async function sendDueReminders(opts: { tenantId?: string; deadline?: number } = {}): Promise<ReminderRound[]> {
  const deadline = opts.deadline ?? Date.now() + DEFAULT_BUDGET_MS;
  const sessoes = await prisma.whatsAppSession.findMany({
    where: opts.tenantId ? { tenantId: opts.tenantId } : undefined,
    select: { tenantId: true, reminderDays: true, notifyOnCreate: true },
  });
  const diasDe = new Map(sessoes.map((s) => [s.tenantId, readReminderDays(s.reminderDays)]));
  const avisaAoMarcar = new Set(sessoes.filter((s) => s.notifyOnCreate).map((s) => s.tenantId));
  // As mais próximas primeiro: se o tempo acabar, o que fica é o lembrete de uma semana, não o de amanhã.
  const rodadas = [...new Set([1, ...[...diasDe.values()].flat()])].sort((a, b) => a - b);
  const comDia = (days: number) => sessoes.filter((s) => diasDe.get(s.tenantId)?.includes(days)).map((s) => s.tenantId);

  const today = clinicToday();
  const recemMarcada = new Date(Date.now() - JUST_BOOKED_MS);
  const porDia: ReminderRound[] = [];

  for (const days of rodadas) {
    // Appointments are stored as wall-clock-in-UTC, so "N days from now in the
    // clinic" is the UTC calendar day matching that clinic date. On the day
    // itself, only what is still ahead of the morning run.
    const date = format(addDays(parseISO(today), days), 'yyyy-MM-dd');
    const from = new Date(`${date}T${days === 0 ? SAME_DAY_FROM : '00:00'}:00.000Z`);
    const to = new Date(`${date}T23:59:59.999Z`);
    const comOutrosDias = sessoes.map((s) => s.tenantId).filter((t) => !comDia(days).includes(t));
    const rodada: ReminderRound = { days, date, candidates: 0, sent: 0, failed: 0, deferred: 0 };
    porDia.push(rodada);

    const daClinica = {
      AND: [
        // Sem nada salvo, a clínica fica no padrão (1 dia antes).
        { tenantId: days === 1 ? { notIn: comOutrosDias } : { in: comDia(days) } },
        ...(opts.tenantId ? [{ tenantId: opts.tenantId }] : []),
      ],
    };
    // O lembrete deste dia que já conta: os antigos não guardavam o dia (eram
    // todos de 1 dia; o reenvio também não guarda, e não conta como lembrete), e "enviando" parado há mais de 10 minutos não conta
    // (a função caiu no meio do envio; tenta de novo).
    const lembreteFeito = {
      direction: 'OUTBOUND' as const,
      templateName: WHATSAPP_TEMPLATES.appointmentConfirmation,
      OR: days === 1 ? [{ reminderDays: 1 }, { reminderDays: null, resendStep: null }] : [{ reminderDays: days }],
      NOT: { status: 'PENDING' as const, createdAt: { lt: new Date(Date.now() - STALE_PENDING_MS) } },
    };

    // Remarcadas para este dia: o lembrete de antes da remarcação não vale mais.
    const remarcadas = await prisma.appointmentReschedule.groupBy({
      by: ['appointmentId'],
      where: { ...(opts.tenantId ? { tenantId: opts.tenantId } : {}), toStart: { gte: from, lte: to } },
      _max: { createdAt: true },
    });
    const remarcadaEm = new Map(remarcadas.map((r) => [r.appointmentId, r._max.createdAt]));

    // Página por página na ordem da consulta. A posição vai pela última hora e id
    // (e não por cursor do Prisma): quem recebeu o lembrete sai do filtro no meio do caminho.
    let depois: { startTime: Date; id: string } | null = null;
    for (;;) {
      if (Date.now() >= deadline) break;
      const pagina: { id: string; tenantId: string; createdAt: Date; startTime: Date; messages: { createdAt: Date }[] }[] = await prisma.appointment.findMany({
        where: {
          AND: [
            ...daClinica.AND,
            ...(depois ? [{ OR: [{ startTime: { gt: depois.startTime } }, { startTime: depois.startTime, id: { gt: depois.id } }] }] : []),
          ],
          startTime: { gte: from, lte: to },
          status: { in: ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] },
          // Paciente excluído não recebe nada.
          patient: { deletedAt: null },
          OR: [{ messages: { none: lembreteFeito } }, ...(remarcadaEm.size ? [{ id: { in: [...remarcadaEm.keys()] } }] : [])],
        },
        select: {
          id: true,
          tenantId: true,
          createdAt: true,
          startTime: true,
          messages: { where: lembreteFeito, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
        },
        orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
        take: PAGE,
      });
      if (!pagina.length) break;
      const ultima = pagina[pagina.length - 1];
      depois = { startTime: ultima.startTime, id: ultima.id };

      // Clínica em só leitura (teste acabou sem plano, fatura vencida) não manda
      // lembrete: o paciente responderia "quero remarcar" e ninguém conseguiria
      // remarcar pelo sistema. Pagou, os lembretes voltam na manhã seguinte.
      const semPlano = await readonlyTenants(pagina.map((a) => a.tenantId));
      const enviar = pagina.filter((appt) => {
        if (semPlano.has(appt.tenantId)) return false;
        // Já recebeu este lembrete e não foi remarcada depois dele.
        if (reminderStillValid(appt.messages[0]?.createdAt ?? null, remarcadaEm.get(appt.id) ?? null)) return false;
        // Marcou há pouco: acabou de receber o aviso do agendamento.
        const avisada = !diasDe.has(appt.tenantId) || avisaAoMarcar.has(appt.tenantId);
        return !(avisada && appt.createdAt > recemMarcada);
      });

      rodada.candidates += enviar.length;
      rodada.deferred += await runWithinBudget(enviar, REMINDER_CONCURRENCY, deadline, async (appt) => {
        try {
          const res = await dispatchAppointmentMessage(appt.id, 'reminder', { reminderDays: days });
          if (res.success) rodada.sent++;
          else rodada.failed++;
        } catch {
          rodada.failed++;
        }
      });
      if (pagina.length < PAGE) break;
    }
  }
  // Mesma ordem de sempre na resposta do cron: do mais distante para o mais próximo.
  return porDia.sort((a, b) => b.days - a.days);
}
