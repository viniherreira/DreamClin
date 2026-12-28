'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@clinicaiq/db';
import { currentPlatformAdminEmail } from '@/lib/platform-admin-server';
import { complimentaryNote, trialExtension } from '@/lib/platform-admin-actions';
import { stopComplimentaryBilling } from '@/lib/complimentary';
import { syncBillingValue, turnOffCrm, turnOnCrm } from '@/crm/addon';

/**
 * O que o painel admin muda numa clínica. Cada ação confere de novo quem é
 * admin (a página já conferiu, mas uma Server Action pode ser chamada direto)
 * e deixa uma linha no registro de auditoria da própria clínica, com o e-mail
 * de quem fez: `userId` fica nulo porque o admin não é da equipe dela.
 */

export type AdminResult = { ok: true; message: string } | { ok: false; message: string };

const NEGADO: AdminResult = { ok: false, message: 'Só quem cuida do DreamClin pode fazer isso.' };

async function contexto(tenantId: string) {
  const admin = await currentPlatformAdminEmail();
  if (!admin) return null;
  const sub = await prisma.subscription.findUnique({
    where: { tenantId },
    select: {
      id: true,
      tenantId: true,
      status: true,
      trialEndsAt: true,
      complimentary: true,
      asaasSubscriptionId: true,
      crmEnabled: true,
    },
  });
  return { admin, sub };
}

function registrar(tenantId: string, subscriptionId: string, action: string, admin: string, extra: Record<string, unknown> = {}) {
  return prisma.auditLog.create({
    data: { tenantId, userId: null, action, entity: 'Subscription', entityId: subscriptionId, metadata: { by: admin, ...extra } },
  });
}

function atualizar(tenantId: string) {
  revalidatePath(`/admin/clinicas/${tenantId}`);
  revalidatePath('/admin');
}

async function sincronizar(tenantId: string) {
  await syncBillingValue(tenantId).catch((e) =>
    console.error('[admin] valor da assinatura não sincronizado', tenantId, e instanceof Error ? e.message : e),
  );
}

export async function grantComplimentaryAction(tenantId: string, rawNote: string): Promise<AdminResult> {
  const ctx = await contexto(tenantId);
  if (!ctx) return NEGADO;
  if (!ctx.sub) return { ok: false, message: 'A clínica não tem assinatura.' };
  if (ctx.sub.complimentary) return { ok: false, message: 'A clínica já está em cortesia.' };
  const nota = complimentaryNote(rawNote);
  if (!nota.ok) return { ok: false, message: nota.error };

  await prisma.$transaction([
    prisma.subscription.update({ where: { id: ctx.sub.id }, data: { complimentary: true, complimentaryNote: nota.note } }),
    registrar(tenantId, ctx.sub.id, 'ADMIN_COMPLIMENTARY_GRANTED', ctx.admin, { note: nota.note }),
  ]);
  // O acesso já vale; falta parar o Asaas. Se ele recusar agora, a
  // reconciliação diária tenta de novo.
  const cobrancaParada = await stopComplimentaryBilling(ctx.sub).catch((e) => {
    console.error('[admin] cortesia: Asaas não encerrou a cobrança', tenantId, e);
    return null;
  });
  atualizar(tenantId);
  return {
    ok: true,
    message:
      cobrancaParada === null
        ? 'Cortesia concedida. O Asaas não respondeu: a cobrança será encerrada na rotina diária.'
        : 'Cortesia concedida. A cobrança no Asaas foi encerrada.',
  };
}

export async function removeComplimentaryAction(tenantId: string): Promise<AdminResult> {
  const ctx = await contexto(tenantId);
  if (!ctx) return NEGADO;
  if (!ctx.sub?.complimentary) return { ok: false, message: 'A clínica não está em cortesia.' };
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: ctx.sub.id }, data: { complimentary: false, complimentaryNote: null } }),
    registrar(tenantId, ctx.sub.id, 'ADMIN_COMPLIMENTARY_REMOVED', ctx.admin),
  ]);
  atualizar(tenantId);
  return { ok: true, message: 'Cortesia retirada. O acesso agora segue as datas da assinatura.' };
}

export async function extendTrialAction(tenantId: string, days: number): Promise<AdminResult> {
  const ctx = await contexto(tenantId);
  if (!ctx) return NEGADO;
  if (!ctx.sub) return { ok: false, message: 'A clínica não tem assinatura.' };
  const r = trialExtension(ctx.sub, days, new Date());
  if (!r.ok) return { ok: false, message: r.error };
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: ctx.sub.id }, data: { status: 'TRIALING', trialEndsAt: r.trialEndsAt } }),
    registrar(tenantId, ctx.sub.id, 'ADMIN_TRIAL_EXTENDED', ctx.admin, {
      days,
      from: ctx.sub.trialEndsAt?.toISOString() ?? null,
      to: r.trialEndsAt.toISOString(),
    }),
  ]);
  atualizar(tenantId);
  return { ok: true, message: `Teste estendido em ${days} dias.` };
}

/**
 * Liga ou desliga o CRM pelas mesmas regras da tela de Plano (`crm/addon.ts`):
 * teste de 14 dias na primeira vez, valor recalculado no Asaas. Quem fica com
 * acesso ao CRM é o proprietário da clínica.
 */
export async function setCrmAction(tenantId: string, on: boolean): Promise<AdminResult> {
  const ctx = await contexto(tenantId);
  if (!ctx) return NEGADO;
  if (!ctx.sub) return { ok: false, message: 'A clínica não tem assinatura.' };
  if (ctx.sub.crmEnabled === on) return { ok: true, message: on ? 'O CRM já está ligado.' : 'O CRM já está desligado.' };

  const dono = await prisma.user.findFirst({
    where: { tenantId, active: true, role: 'OWNER' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!dono) return { ok: false, message: 'A clínica não tem um proprietário ativo para receber o acesso ao CRM.' };

  const r = on ? await turnOnCrm(tenantId, dono.id) : await turnOffCrm(tenantId, dono.id);
  if (!r.ok) return { ok: false, message: r.message };
  await registrar(tenantId, ctx.sub.id, on ? 'ADMIN_CRM_ENABLED' : 'ADMIN_CRM_DISABLED', ctx.admin);
  await sincronizar(tenantId);
  atualizar(tenantId);
  return { ok: true, message: on ? 'CRM ligado. O proprietário já tem acesso.' : 'CRM desligado. Os leads ficam guardados.' };
}

const NOTA_MAX = 2000;

/** Guarda uma nota interna sobre a clínica. Ela nunca aparece para a clínica. */
export async function addNoteAction(tenantId: string, rawBody: string): Promise<AdminResult> {
  const admin = await currentPlatformAdminEmail();
  if (!admin) return NEGADO;
  const body = String(rawBody ?? '').trim();
  if (!body) return { ok: false, message: 'Escreva a nota antes de salvar.' };
  if (body.length > NOTA_MAX) return { ok: false, message: `A nota passa de ${NOTA_MAX} caracteres.` };
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) return { ok: false, message: 'Clínica não encontrada.' };
  await prisma.$transaction(async (tx) => {
    const nota = await tx.adminNote.create({ data: { tenantId, body, authorEmail: admin } });
    await tx.auditLog.create({
      data: { tenantId, userId: null, action: 'ADMIN_NOTE_ADDED', entity: 'AdminNote', entityId: nota.id, metadata: { by: admin } },
    });
  });
  atualizar(tenantId);
  revalidatePath('/admin/atividade');
  return { ok: true, message: 'Nota salva.' };
}

/** Apaga uma nota. A linha de auditoria guarda o texto, para não sumir sem rastro. */
export async function deleteNoteAction(tenantId: string, noteId: string): Promise<AdminResult> {
  const admin = await currentPlatformAdminEmail();
  if (!admin) return NEGADO;
  // O tenantId entra no filtro: um id de nota de outra clínica não apaga nada.
  const nota = await prisma.adminNote.findFirst({ where: { id: noteId, tenantId }, select: { id: true, body: true, authorEmail: true } });
  if (!nota) return { ok: false, message: 'Essa nota já foi apagada.' };
  await prisma.$transaction([
    prisma.adminNote.deleteMany({ where: { id: nota.id, tenantId } }),
    prisma.auditLog.create({
      data: {
        tenantId,
        userId: null,
        action: 'ADMIN_NOTE_DELETED',
        entity: 'AdminNote',
        entityId: nota.id,
        metadata: { by: admin, author: nota.authorEmail, body: nota.body },
      },
    }),
  ]);
  atualizar(tenantId);
  revalidatePath('/admin/atividade');
  return { ok: true, message: 'Nota apagada.' };
}
