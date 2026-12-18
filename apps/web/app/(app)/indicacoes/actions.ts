'use server';

import { revalidatePath } from 'next/cache';
import { prisma, Prisma } from '@clinicaiq/db';
import { financeEnabled } from '@/fin/flag';
import { finWrite } from '@/fin/guard';
import { lockWallet } from '@/fin/settle';
import { capabilityBlocked, hasCapability } from '@/lib/access';
import { siteUrl } from '@/lib/company';
import { addDays, dayToDate, isDay } from '@/lib/financeiro/dates';
import { fromCents, toCents } from '@/lib/financeiro/money';
import { referralReport, rewardProblem, STAGES, type ReferralReport, type RewardInput } from '@/lib/referrals';
import { ensureReferralToken, loadReferrals, referralGate } from '@/lib/referrals-server';
import { dispatchReferralThanks } from '@/lib/whatsapp';

type Result<T = undefined> = { ok: true; data: T } | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });
const SUMIU = 'Indicação não encontrada. Atualize a página.';
const JA_FOI = 'A recompensa desta indicação já foi registrada.';

const limpa = (input: RewardInput): RewardInput => ({ type: input?.type, amountCents: input?.amountCents ?? null, note: String(input?.note ?? '').trim() || null });

/** A recepção confirma à mão, quando a clínica considera que a indicação já valeu. Só para a frente. */
export async function confirmReferral(id: string): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId, db } = gate.ctx;
  const antes = STAGES.slice(0, STAGES.indexOf('CONFIRMED'));
  const r = await db.referral.updateMany({ where: { id: String(id), cancelledAt: null, stage: { in: antes } }, data: { stage: 'CONFIRMED', stageAt: new Date() } });
  if (!r.count) return fail('Esta indicação já está confirmada ou saiu da lista. Atualize a página.');
  await db.auditLog.create({ data: { tenantId, userId, action: 'CONFIRM', entity: 'Referral', entityId: String(id) } });
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

/** "Não foi indicação": sai do quadro e o "Indicado por" some da ficha. */
export async function dismissReferral(id: string): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId, db } = gate.ctx;
  const r = await db.referral.findFirst({ where: { id: String(id), cancelledAt: null }, select: { id: true, stage: true, patientId: true } });
  if (!r) return fail(SUMIU);
  if (r.stage === 'REWARDED') return fail('Esta indicação já foi recompensada. Desfaça a recompensa primeiro.');
  await db.$transaction([
    db.referral.update({ where: { id: r.id }, data: { cancelledAt: new Date() } }),
    ...(r.patientId ? [db.patient.update({ where: { id: r.patientId }, data: { referredById: null, referredBy: null } })] : []),
    db.auditLog.create({ data: { tenantId, userId, action: 'CANCEL', entity: 'Referral', entityId: r.id } }),
  ]);
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

/** Registra a recompensa e leva a indicação para "Recompensada". O crédito entra na carteira de quem indicou. */
export async function rewardReferral(id: string, input: RewardInput): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId, db } = gate.ctx;
  const d = limpa(input);
  const r = await db.referral.findFirst({
    where: { id: String(id), cancelledAt: null },
    select: { id: true, patientId: true, referrerId: true, stage: true, referrer: { select: { deletedAt: true } } },
  });
  if (!r) return fail(SUMIU);
  if (r.stage === 'REWARDED') return fail(JA_FOI);
  if (!r.patientId) return fail('A pessoa indicada ainda não é paciente. Registre a recompensa depois do cadastro dela.');
  const problema = rewardProblem(d, { referrerIsPatient: Boolean(r.referrerId && !r.referrer?.deletedAt), wallet: await financeEnabled(tenantId) });
  if (problema) return fail(problema);
  if (d.type === 'WALLET') {
    const fin = await finWrite('fin_receber');
    if (!fin.ok) return fail(fin.message);
  }
  try {
    await gate.ctx.db.$transaction(async (tx) => {
      // A recompensa é única por indicação: o segundo clique para aqui, antes do crédito.
      const recompensa = await tx.referralReward.create({
        data: { tenantId, referralId: r.id, type: d.type, amount: d.amountCents === null ? null : fromCents(d.amountCents), note: d.note, createdById: userId },
      });
      if (d.type === 'WALLET') {
        await lockWallet(tx, tenantId, r.referrerId!);
        const credito = await tx.walletEntry.create({
          data: { tenantId, patientId: r.referrerId!, amount: fromCents(d.amountCents!), reason: 'REWARD', description: 'Recompensa de indicação', createdById: userId },
        });
        await tx.referralReward.updateMany({ where: { id: recompensa.id, tenantId }, data: { walletEntryId: credito.id } });
      }
      await tx.referral.updateMany({ where: { id: r.id, tenantId }, data: { stage: 'REWARDED', stageAt: new Date() } });
      await tx.auditLog.create({ data: { tenantId, userId, action: 'REWARD', entity: 'Referral', entityId: r.id, metadata: { tipo: d.type, ...(d.amountCents ? { valor: fromCents(d.amountCents) } : {}) } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return fail(JA_FOI);
    throw e;
  }
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

class SaldoUsado extends Error {}

/** Recompensa registrada por engano. Só dono e administrador, e só se o crédito ainda está na carteira. */
export async function undoReward(id: string): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId } = gate.ctx;
  const bloqueio = await capabilityBlocked(tenantId, 'fin_estornar');
  if (bloqueio) return fail(bloqueio);
  try {
    const desfez = await gate.ctx.db.$transaction(async (tx) => {
      const r = await tx.referral.findFirst({ where: { id: String(id), tenantId }, select: { id: true, referrerId: true, reward: true } });
      if (!r?.reward) return false;
      // Quem tira a linha é quem devolve o crédito: dois cliques não tiram duas vezes.
      if (!(await tx.referralReward.deleteMany({ where: { id: r.reward.id, tenantId } })).count) return false;
      if (r.reward.walletEntryId && r.referrerId) {
        const valor = toCents(r.reward.amount);
        if ((await lockWallet(tx, tenantId, r.referrerId)) < valor) throw new SaldoUsado();
        await tx.walletEntry.create({ data: { tenantId, patientId: r.referrerId, amount: fromCents(-valor), reason: 'REVERSAL', description: 'Recompensa de indicação desfeita', createdById: userId } });
      }
      await tx.referral.updateMany({ where: { id: r.id, tenantId }, data: { stage: 'CONFIRMED', stageAt: new Date() } });
      await tx.auditLog.create({ data: { tenantId, userId, action: 'REWARD_UNDO', entity: 'Referral', entityId: r.id, metadata: { tipo: r.reward.type, valor: fromCents(toCents(r.reward.amount)) } } });
      return true;
    });
    if (!desfez) return fail(SUMIU);
  } catch (e) {
    if (e instanceof SaldoUsado) return fail('O crédito já foi usado pelo paciente, então não dá para desfazer.');
    throw e;
  }
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

/** A recompensa padrão da clínica. Nula desliga a sugestão. */
export async function saveRewardRule(input: RewardInput | null): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId, db } = gate.ctx;
  const bloqueio = await capabilityBlocked(tenantId, 'configuracoes');
  if (bloqueio) return fail(bloqueio);
  const d = input && limpa(input);
  const problema = d && rewardProblem(d, { referrerIsPatient: true, wallet: await financeEnabled(tenantId) });
  if (problema) return fail(problema);
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const atual = t?.settings && typeof t.settings === 'object' ? (t.settings as Record<string, unknown>) : {};
  await prisma.tenant.update({ where: { id: tenantId }, data: { settings: { ...atual, referral: d ? { ...d } : {} } as Prisma.InputJsonObject } });
  await db.auditLog.create({ data: { tenantId, userId, action: 'UPDATE', entity: 'ReferralRule', entityId: tenantId } });
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

/** O link que o paciente manda para quem ele quer indicar. */
export async function patientReferralLink(patientId: string): Promise<Result<{ url: string }>> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const token = await ensureReferralToken(gate.ctx.db, String(patientId));
  return token ? { ok: true, data: { url: `${siteUrl()}/indicacao/${token}` } } : fail('Paciente não encontrado.');
}

const MOTIVO: Record<string, string> = {
  'patient-opted-out': 'Esta pessoa pediu para não receber mensagens.',
  'patient-without-phone': 'Esta pessoa está sem celular no cadastro.',
  'patient-unavailable': 'Este paciente está inativo.',
  'referral-unavailable': 'Aguardando a Meta aprovar o texto. Acompanhe em Configurações, Comunicação.',
};

/** "Agradecer pelo WhatsApp". Cada indicação é agradecida uma vez só. */
export async function thankReferrer(referrerId: string): Promise<Result> {
  const gate = await referralGate();
  if (!gate.ok) return gate;
  const { tenantId, userId, db } = gate.ctx;
  const id = String(referrerId);
  const token = await ensureReferralToken(db, id);
  if (!token) return fail('Paciente não encontrado.');
  // Marca antes de mandar: dois cliques não viram duas mensagens.
  const agora = new Date();
  const marcadas = await db.referral.updateMany({ where: { referrerId: id, cancelledAt: null, thankedAt: null }, data: { thankedAt: agora } });
  if (!marcadas.count) return fail('Todas as indicações desta pessoa já foram agradecidas.');
  const r = await dispatchReferralThanks(tenantId, id, `${siteUrl()}/indicacao/${token}`).catch(() => ({ success: false, error: 'send-failed' }));
  if (!r.success) {
    await db.referral.updateMany({ where: { referrerId: id, thankedAt: agora }, data: { thankedAt: null } });
    return fail(MOTIVO[r.error ?? ''] ?? 'O WhatsApp não aceitou a mensagem. Tente de novo em alguns minutos.');
  }
  await db.auditLog.create({ data: { tenantId, userId, action: 'THANK', entity: 'Patient', entityId: id } });
  revalidatePath('/indicacoes');
  return { ok: true, data: undefined };
}

export interface ReportData extends ReferralReport {
  showMoney: boolean;
}

export async function referralReportAction(from: string, to: string): Promise<Result<ReportData>> {
  const gate = await referralGate(false);
  if (!gate.ok) return gate;
  if (!isDay(from) || !isDay(to) || from > to) return fail('Confira o período.');
  const { tenantId } = gate.ctx;
  const showMoney = await hasCapability(tenantId, 'financeiro');
  // Um dia de folga dos dois lados: o corte exato, no fuso da clínica, é do relatório.
  const rows = await loadReferrals(tenantId, { where: { createdAt: { gte: dayToDate(addDays(from, -1)), lt: dayToDate(addDays(to, 2)) } }, showMoney });
  const fontes = rows.map((r) => ({ ...r, approvedCents: r.approvedCents ?? 0, receivedCents: r.receivedCents ?? 0, toThank: Boolean(r.referrerId) && !r.thankedOn }));
  return { ok: true, data: { showMoney, ...referralReport(fontes, from, to) } };
}
