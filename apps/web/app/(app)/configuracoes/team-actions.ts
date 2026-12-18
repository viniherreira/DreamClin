'use server';

import { clerkClient } from '@clerk/nextjs/server';
import { prisma, Prisma } from '@clinicaiq/db';
import { revalidatePath } from 'next/cache';
import { z } from '@/lib/zod';
import { capabilityBlocked, writeBlocked } from '@/lib/access';
import { can, isRole, type Role } from '@/lib/permissions';
import { INVITE_VALID_DAYS, podeMexerNoPapel, podeRemover } from '@/lib/team';
import { syncBillingValue } from '@/crm/addon';
import { siteUrl } from '@/lib/company';
import { requireOwner } from './owner';

/** Mudanças na equipe mexem na cobrança do CRM (quem passar do incluído no plano). Falha no Asaas
 *  não desfaz a mudança: a rotina diária acerta o valor depois. */
async function sincronizarCobranca(tenantId: string) {
  try {
    await syncBillingValue(tenantId);
  } catch (error) {
    console.error('[equipe] valor da assinatura não sincronizado', tenantId, error instanceof Error ? error.message : error);
  }
}

// ─── Equipe ────────────────────────────────────────────────────────────────────

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  createdAt: Date;
  /** Quando o acesso foi encerrado. Nulo enquanto a pessoa está na equipe. */
  deactivatedAt: Date | null;
  /** Quem está olhando a tela. Não dá para rebaixar ou remover a si mesmo. */
  isSelf: boolean;
  /** Unidades em que trabalha; vazio = todas. */
  unitIds: string[];
}

export async function listTeam(): Promise<TeamMember[]> {
  const { tenantId, userId, role } = await requireOwner();
  // Toda função marcada 'use server' é um endereço que dá para chamar de fora,
  // não só um dado que a página busca. Esconder a aba não esconde isto.
  if (!can(role, 'equipe')) return [];
  const users = await prisma.user.findMany({
    where: { tenantId },
    orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      createdAt: true,
      deactivatedAt: true,
      unitIds: true,
    },
  });
  return users.map((u) => ({ ...u, role: u.role as Role, isSelf: u.id === userId }));
}

/**
 * Troca o papel de alguém da equipe.
 *
 * Duas travas que existem para a clínica não se trancar para fora: ninguém muda
 * o próprio papel, e a última pessoa com acesso às configurações não pode
 * perdê-lo. Sem a segunda, um dono que se rebaixasse a recepcionista deixaria a
 * clínica sem ninguém capaz de desfazer — e não existe tela de suporte para
 * resolver isso depois.
 */
export async function updateTeamRole(
  targetUserId: string,
  role: string,
): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId, role: atorRole } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  if (!isRole(role)) return { ok: false, message: 'Perfil inválido.' };
  if (targetUserId === userId) {
    return { ok: false, message: 'Você não pode alterar o seu próprio perfil.' };
  }

  const alvo = await prisma.user.findFirst({
    where: { id: targetUserId, tenantId },
    select: { id: true, role: true },
  });
  if (!alvo) return { ok: false, message: 'Usuário não encontrado.' };

  const hierarquia = podeMexerNoPapel({ atorRole, papelAtual: alvo.role, papelNovo: role });
  if (!hierarquia.ok) return { ok: false, message: hierarquia.motivo };

  // Quem cuida da equipe (convidar, trocar perfil, cobrança): a recepção também
  // abre as configurações, mas não resgata a clínica sem um administrador.
  if (can(alvo.role, 'equipe') && !can(role, 'equipe')) {
    const restantes = await prisma.user.count({
      where: { tenantId, active: true, role: { in: ['OWNER', 'ADMIN'] }, NOT: { id: targetUserId } },
    });
    if (restantes === 0) {
      return { ok: false, message: 'A clínica ficaria sem ninguém para cuidar da equipe e do plano.' };
    }
  }

  // Perfil novo, cargo do CRM e unidades voltam ao padrão: o que valia para o
  // perfil antigo não passa para o novo.
  await prisma.user.update({
    where: { id: targetUserId },
    data: { role, crmRole: null, crmRights: Prisma.DbNull, unitIds: [] },
  });
  // Virar Profissional tira a pessoa da cobrança do CRM.
  await sincronizarCobranca(tenantId);
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: `ROLE_${alvo.role}_TO_${role}`,
      entity: 'User',
      entityId: targetUserId,
    },
  });

  revalidatePath('/configuracoes');
  return { ok: true };
}

const removeSchema = z
  .object({
    targetUserId: z.string().min(1, 'Usuário inválido.').max(60),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

/**
 * Tira alguém da equipe.
 *
 * Remoção é lógica, nunca física: quem sai criou agendamento, evolução e
 * orçamento, e essas linhas apontam para `users.id`. Apagar levaria a autoria
 * junto — e prontuário sem autor não serve nem para a clínica nem para uma
 * fiscalização.
 *
 * ## Clerk e Postgres não compartilham transação
 *
 * A ordem é deliberada: primeiro o Clerk, depois o nosso banco.
 *
 * - Se o Clerk falhar, nada mudou aqui. O admin tenta de novo e a operação
 *   inteira se repete sem efeito colateral.
 * - Se o nosso banco falhar depois do Clerk, a pessoa já está deslogada e sem
 *   convite pendente, mas continua aparecendo como ativa. O admin vê que não
 *   saiu e clica de novo; a segunda passada completa.
 *
 * Nenhum dos dois estados intermediários concede acesso a mais ninguém — a
 * falha sempre erra para o lado de menos acesso, não de mais. É por isso que a
 * ordem é essa e não a inversa.
 *
 * Idempotente: remover duas vezes devolve sucesso na segunda, sem erro.
 */
export async function removeTeamMember(input: {
  targetUserId: string;
  reason?: string;
}): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId, role } = await requireOwner();

  const parsed = removeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Dados inválidos.' };
  }
  const { targetUserId, reason } = parsed.data;

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  const equipe = await prisma.user.findMany({
    where: { tenantId },
    select: { id: true, name: true, role: true, active: true, clerkUserId: true, email: true },
  });

  // Já saiu numa tentativa anterior que morreu no meio: completar em silêncio é
  // melhor do que devolver erro para quem está só repetindo o clique.
  const alvo = equipe.find((m) => m.id === targetUserId);
  if (alvo && !alvo.active) {
    revalidatePath('/configuracoes');
    return { ok: true };
  }

  const veredito = podeRemover({
    atorId: userId,
    atorRole: role,
    alvoId: targetUserId,
    equipe: equipe.map((m) => ({ id: m.id, nome: m.name, role: m.role, ativo: m.active })),
  });
  if (!veredito.ok) return { ok: false, message: veredito.motivo };
  if (!alvo) return { ok: false, message: 'Pessoa não encontrada nesta clínica.' };

  const email = alvo.email.toLowerCase();

  // ─── Clerk primeiro ────────────────────────────────────────────────────────
  try {
    const clerk = await clerkClient();

    // 1. Convites pendentes deste e-mail, e os que ela mesma mandou. Um convite
    //    vivo deixaria a pessoa (ou quem ela chamou) entrar depois de removida.
    const pendentes = await prisma.invitation.findMany({
      where: { tenantId, status: 'PENDING', OR: [{ email }, { invitedById: targetUserId }] },
      select: { id: true, clerkInvitationId: true },
    });
    for (const convite of pendentes) {
      if (!convite.clerkInvitationId) continue;
      await clerk.invitations.revokeInvitation(convite.clerkInvitationId).catch(() => {
        // Já aceito ou já revogado lá. Marcar do nosso lado ainda basta.
      });
    }

    // 2. Sessões abertas. Sem isto o acesso só morreria quando o token
    //    expirasse — "removido" que continua trabalhando por horas.
    if (alvo.clerkUserId) {
      const sessoes = await clerk.sessions.getSessionList({ userId: alvo.clerkUserId });
      for (const sessao of sessoes.data) {
        if (sessao.status !== 'active') continue;
        await clerk.sessions.revokeSession(sessao.id).catch(() => undefined);
      }

      // 3. O vínculo com a clínica guardado na conta do Clerk sai também. Conta
      //    que já não existe lá (404) não tem o que limpar.
      await clerk.users
        .updateUserMetadata(alvo.clerkUserId, { publicMetadata: { tenantId: null } })
        .catch((e: unknown) => {
          if ((e as { status?: number })?.status !== 404) throw e;
        });
    }
  } catch (error) {
    console.error('[equipe] Clerk falhou ao remover', error);
    return {
      ok: false,
      message: 'Não foi possível encerrar o acesso agora. Tente de novo. Nada foi alterado.',
    };
  }

  // ─── Nosso banco depois ────────────────────────────────────────────────────
  await prisma.$transaction([
    prisma.user.update({
      where: { id: targetUserId },
      data: {
        active: false,
        deactivatedAt: new Date(),
        deactivatedById: userId,
        deactivationReason: reason || null,
        // Liberar a conta do Clerk é o que permite reconvidar este e-mail
        // depois: `clerkUserId` é único no banco inteiro.
        clerkUserId: null,
        previousClerkUserId: alvo.clerkUserId,
        // Quem sai da equipe sai também da cobrança do CRM.
        crmSeat: false,
      },
    }),
    prisma.invitation.updateMany({
      where: { tenantId, status: 'PENDING', OR: [{ email }, { invitedById: targetUserId }] },
      data: { status: 'REVOKED' },
    }),
    prisma.auditLog.create({
      data: {
        tenantId,
        userId,
        action: `USER_REMOVED_${alvo.role}`,
        entity: 'User',
        entityId: targetUserId,
        metadata: reason ? { motivo: reason } : undefined,
      },
    }),
  ]);
  await sincronizarCobranca(tenantId);

  revalidatePath('/configuracoes');
  return { ok: true };
}

// ─── Convites ──────────────────────────────────────────────────────────────────

export interface PendingInvite {
  id: string;
  email: string;
  role: Role;
  createdAt: Date;
  /**
   * Preenchido quando o convite nunca vai poder ser aceito. Sem isto a tela
   * dizia "aguardando resposta" para sempre, e ninguém tinha como descobrir que
   * o problema não era a pessoa ter esquecido de abrir o e-mail.
   */
  bloqueio: string | null;
}

/** O motivo, escrito uma vez só, porque aparece ao convidar e ao listar. */
const CONTA_EM_OUTRA_CLINICA =
  'Este e-mail já tem uma conta DreamClin em outra clínica. Cada conta pertence a uma clínica só. Convide a pessoa por outro e-mail.';

/**
 * E-mails desta lista que já têm conta em outra clínica.
 *
 * `users.clerkUserId` é único no banco inteiro: uma conta pertence a uma clínica
 * e só. Quem já tem conta em outro lugar aceita o convite, entra, e cai na
 * clínica antiga — o vínculo novo é impossível de criar.
 */
async function emailsPresosEmOutraClinica(
  tenantId: string,
  emails: string[],
): Promise<Set<string>> {
  if (emails.length === 0) return new Set();
  const contas = await prisma.user.findMany({
    // Só conta quem está *ativo* em outra clínica. Quem foi removido de lá
    // liberou a conta do Clerk ao sair e pode perfeitamente entrar aqui.
    where: { email: { in: emails, mode: 'insensitive' }, active: true, NOT: { tenantId } },
    select: { email: true },
  });
  return new Set(contas.map((u) => u.email.toLowerCase()));
}

export async function listInvites(): Promise<PendingInvite[]> {
  const { tenantId, role } = await requireOwner();
  if (!can(role, 'equipe')) return [];
  const rows = await prisma.invitation.findMany({
    where: { tenantId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, email: true, role: true, createdAt: true },
  });

  const presos = await emailsPresosEmOutraClinica(
    tenantId,
    rows.map((r) => r.email),
  );

  const vencimento = Date.now() - INVITE_VALID_DAYS * 86_400_000;
  return rows.map((r) => ({
    ...r,
    role: r.role as Role,
    bloqueio: presos.has(r.email.toLowerCase())
      ? CONTA_EM_OUTRA_CLINICA
      : r.createdAt.getTime() < vencimento
        ? `Venceu: o convite vale ${INVITE_VALID_DAYS} dias. Reenvie para a pessoa conseguir entrar.`
        : null,
  }));
}

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('E-mail inválido').max(160),
  role: z.string().refine(isRole, 'Perfil inválido'),
});

/**
 * Convida alguém para esta clínica.
 *
 * Quem manda o e-mail é o Clerk (`notify: true`) — não temos provedor de e-mail
 * e não precisamos de um. A pessoa recebe o link, se cadastra e **define a
 * própria senha**; nós nunca vemos nem guardamos senha nenhuma.
 *
 * O convite fica gravado dos dois lados de propósito. O `publicMetadata` leva a
 * clínica e o perfil até o usuário novo, mas o vínculo não depende disso: no
 * onboarding procuramos um convite pendente pelo e-mail que o Clerk já
 * verificou. Se o metadata não vier, o convite ainda vale.
 */
export async function inviteTeamMember(input: {
  email: string;
  role: string;
}): Promise<{ ok: boolean; message?: string; inviteUrl?: string }> {
  const { tenantId, userId, role: atorRole } = await requireOwner();

  const bloqueio = await writeBlocked(tenantId);
  if (bloqueio) return { ok: false, message: bloqueio };

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Dados inválidos.' };
  }
  const { email, role } = parsed.data;

  const hierarquia = podeMexerNoPapel({ atorRole, papelAtual: null, papelNovo: role });
  if (!hierarquia.ok) return { ok: false, message: hierarquia.motivo };

  // Já está na equipe agora? Convidar de novo criaria uma segunda conta para a
  // mesma pessoa, e ela entraria sem o histórico que já tem.
  //
  // Quem foi *removido* é outro caso: convidar de novo é justamente o jeito de
  // trazer a pessoa de volta. A linha antiga continua no banco por causa da
  // autoria, e é ela que será reativada quando o convite for aceito.
  const jaAtivo = await prisma.user.findFirst({
    where: { tenantId, active: true, email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  });
  if (jaAtivo) {
    return { ok: false, message: 'Esta pessoa já faz parte da equipe.' };
  }

  // Recusar aqui é melhor do que mandar um convite que não tem como dar certo:
  // a pessoa receberia o e-mail, aceitaria, cairia na clínica antiga dela, e o
  // convite ficaria "aguardando resposta" sem ninguém entender o motivo.
  //
  // Isto revela a quem administra uma clínica que um e-mail já está cadastrado
  // no DreamClin. É informação de menos para valer a pena esconder, e o silêncio
  // custava caro demais.
  const presos = await emailsPresosEmOutraClinica(tenantId, [email]);
  if (presos.size > 0) {
    return { ok: false, message: CONTA_EM_OUTRA_CLINICA };
  }

  const appUrl = siteUrl();

  let clerkInvitationId: string | null = null;
  // O e-mail do convite sai pelo Clerk, fora do nosso alcance: quando ele não
  // chega (filtro do provedor, envio do Clerk), a clínica fica sem saída. O
  // link volta para a tela, para quem convidou mandar por WhatsApp.
  let inviteUrl: string | undefined;
  try {
    const clerk = await clerkClient();

    // Reenviar tem que matar o link anterior. Dois convites válidos para o mesmo
    // e-mail significam que um link que a clínica acha revogado continua
    // abrindo a porta.
    const anterior = await prisma.invitation.findUnique({
      where: { tenantId_email: { tenantId, email } },
      select: { clerkInvitationId: true, status: true },
    });
    if (anterior?.status === 'PENDING' && anterior.clerkInvitationId) {
      await clerk.invitations.revokeInvitation(anterior.clerkInvitationId).catch(() => undefined);
    }

    const invite = await clerk.invitations.createInvitation({
      emailAddress: email,
      // Reconvidar depois de um convite expirado não pode virar erro.
      ignoreExisting: true,
      notify: true,
      publicMetadata: { tenantId, role },
      redirectUrl: `${appUrl}/sign-up`,
    });
    clerkInvitationId = invite.id;
    inviteUrl = invite.url ?? undefined;
  } catch (error) {
    // Sem o e-mail do Clerk o convite não chega a lugar nenhum. Falhar aqui é
    // melhor do que gravar um convite que ninguém vai receber.
    console.error('[convite] Clerk recusou', error);
    return {
      ok: false,
      message: 'Não foi possível enviar o convite agora. Confira o e-mail e tente de novo.',
    };
  }

  await prisma.invitation.upsert({
    where: { tenantId_email: { tenantId, email } },
    create: { tenantId, email, role, clerkInvitationId, invitedById: userId },
    update: {
      role,
      clerkInvitationId,
      status: 'PENDING',
      invitedById: userId,
      createdAt: new Date(),
      acceptedAt: null,
    },
  });

  await prisma.auditLog.create({
    data: { tenantId, userId, action: `INVITE_${role}`, entity: 'Invitation', entityId: email },
  });

  revalidatePath('/configuracoes');
  return { ok: true, inviteUrl };
}

export async function revokeInvite(id: string): Promise<{ ok: boolean; message?: string }> {
  const { tenantId, userId } = await requireOwner();

  const semAcesso = await capabilityBlocked(tenantId, 'equipe');
  if (semAcesso) return { ok: false, message: semAcesso };

  const convite = await prisma.invitation.findFirst({
    where: { id, tenantId, status: 'PENDING' },
    select: { id: true, email: true, clerkInvitationId: true },
  });
  if (!convite) return { ok: false, message: 'Convite não encontrado.' };

  if (convite.clerkInvitationId) {
    try {
      const clerk = await clerkClient();
      await clerk.invitations.revokeInvitation(convite.clerkInvitationId);
    } catch {
      // Já aceito ou já revogado no Clerk. Marcar do nosso lado ainda impede
      // que o onboarding aceite este convite.
    }
  }

  await prisma.invitation.update({ where: { id: convite.id }, data: { status: 'REVOKED' } });
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: 'INVITE_REVOKED',
      entity: 'Invitation',
      entityId: convite.email,
    },
  });

  revalidatePath('/configuracoes');
  return { ok: true };
}
