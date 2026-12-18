'use server';

import { auth, clerkClient } from '@clerk/nextjs/server';
import { prisma, Prisma } from '@clinicaiq/db';
import { relinkByVerifiedEmail } from '@/lib/clerk-relink';
import { INVITE_VALID_DAYS } from '@/lib/team';
import { NEW_CLINIC_PRIVACY } from '@/lib/privacy-settings';
import { syncBillingValue } from '@/crm/addon';
import { extraSeatCovered } from '@/lib/plan-change';
import { trialEndFrom } from '@/lib/subscription';
import { DEFAULT_CHOICE, modulesOf, parseProduct, parseTier, productAvailable } from '@/lib/products';
import { clinicTypeAtSignUp } from '@/lib/feature-flags';
import { initialCatalog, parseSegment, type Segment } from '@/lib/segment';
import { MIN_TERM, parseTerm } from '@/lib/terms';
import { redirect } from 'next/navigation';
import { z } from '@/lib/zod';

const schema = z.object({
  name: z.string().min(2, 'Nome deve ter ao menos 2 caracteres').max(100),
  document: z
    .string()
    .optional()
    .transform((v) => v?.replace(/\D/g, '') || undefined)
    .refine((v) => !v || v.length === 14, { message: 'CNPJ inválido' }),
  phone: z
    .string()
    .optional()
    .transform((v) => v?.replace(/\D/g, '') || undefined),
});

function slugify(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

async function uniqueSlug(base: string) {
  let slug = base;
  let suffix = 0;
  while (await prisma.tenant.findUnique({ where: { slug } })) {
    suffix += 1;
    slug = `${base}-${suffix}`;
  }
  return slug;
}

export type OnboardingState =
  /** `home`: para onde ir — a clínica só com o CRM começa no CRM. */
  | { success: true; tenantId: string; home: string }
  | { success: false; errors: Record<string, string[]> };

/**
 * Quem foi convidado entra na clínica existente em vez de abrir uma nova.
 *
 * O e-mail é a chave, e dá para confiar nele porque quem verifica é o Clerk —
 * chegamos aqui já autenticados, com o endereço confirmado por ele. O
 * `publicMetadata` do convite viaja junto e é conferido primeiro, mas o convite
 * gravado no nosso banco é o que decide: se o metadata não vier, o convite
 * continua valendo.
 *
 * Devolve o tenant quando houve convite, ou `null` quando é gente nova abrindo
 * a própria clínica.
 */
async function acceptPendingInvite(
  clerkUserId: string,
  email: string | null,
  metadata: Record<string, unknown> | undefined,
): Promise<string | null> {
  const normalizado = email?.trim().toLowerCase() ?? '';
  const doMetadata = typeof metadata?.tenantId === 'string' ? metadata.tenantId : null;
  // Sem e-mail verificado, convite nenhum: só a clínica do metadata casava com
  // qualquer convite pendente dela, de qualquer pessoa.
  if (!normalizado) return null;

  const convite = await prisma.invitation.findFirst({
    where: {
      status: 'PENDING',
      // Convite tem prazo: um link esquecido (ou cuja revogação no Clerk falhou)
      // não pode abrir a porta meses depois.
      createdAt: { gte: new Date(Date.now() - INVITE_VALID_DAYS * 86_400_000) },
      email: normalizado,
      ...(doMetadata ? { tenantId: doMetadata } : {}),
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, tenantId: true, role: true, email: true },
  });
  if (!convite) return null;

  const clerk = await clerkClient();
  const clerkUser = await clerk.users.getUser(clerkUserId);
  const nome =
    `${clerkUser.firstName ?? ''} ${clerkUser.lastName ?? ''}`.trim() ||
    convite.email.split('@')[0];

  // Já trabalhou aqui e foi removida? Reativar a linha antiga em vez de abrir
  // outra mantém a linha do tempo inteira: as evoluções, os agendamentos e os
  // orçamentos que ela criou continuam apontando para o mesmo cadastro. Duas
  // linhas para a mesma pessoa partiriam esse histórico em dois, e ninguém
  // conseguiria remontá-lo depois.
  const anterior = await prisma.user.findFirst({
    where: {
      tenantId: convite.tenantId,
      active: false,
      email: { equals: convite.email, mode: 'insensitive' },
    },
    orderBy: { deactivatedAt: 'desc' },
    select: { id: true },
  });

  // O CRM é da equipe toda: quem entra numa clínica com o CRM ligado já entra
  // nele também (a tela de Equipe desliga, se a clínica não quiser pagar a mais).
  // No meio de um período já pago, só quando cabe no que foi pago: passar disso
  // tem diferença a pagar, e quem decide é quem cuida da equipe, na tela de Equipe.
  const crm = await prisma.subscription.findUnique({ where: { tenantId: convite.tenantId }, select: { crmEnabled: true } });
  const crmSeat = Boolean(crm?.crmEnabled) && (await extraSeatCovered(convite.tenantId));

  await prisma.$transaction([
    anterior
      ? prisma.user.update({
          where: { id: anterior.id },
          data: {
            clerkUserId,
            name: nome,
            role: convite.role,
            crmSeat,
            // Volta com o perfil do convite novo: cargo, permissões do CRM e
            // unidades de antes não valem mais.
            crmRole: null,
            crmRights: Prisma.DbNull,
            unitIds: [],
            active: true,
            deactivatedAt: null,
            deactivatedById: null,
            deactivationReason: null,
          },
        })
      : prisma.user.create({
          data: {
            tenantId: convite.tenantId,
            clerkUserId,
            name: nome,
            email: convite.email,
            role: convite.role,
            crmSeat,
          },
        }),
    prisma.invitation.update({
      where: { id: convite.id },
      data: { status: 'ACCEPTED', acceptedAt: new Date() },
    }),
    prisma.auditLog.create({
      data: {
        tenantId: convite.tenantId,
        action: anterior ? `INVITE_REACCEPTED_${convite.role}` : `INVITE_ACCEPTED_${convite.role}`,
        entity: 'Invitation',
        entityId: convite.email,
      },
    }),
  ]);

  await clerk.users.updateUserMetadata(clerkUserId, {
    publicMetadata: { tenantId: convite.tenantId, onboardingComplete: true },
  });
  // Mais uma pessoa no CRM pode mudar o valor do plano (usuários além dos incluídos).
  if (crmSeat) {
    await syncBillingValue(convite.tenantId).catch((error) =>
      console.error('[onboarding] valor da assinatura não sincronizado', convite.tenantId, error instanceof Error ? error.message : error),
    );
  }

  return convite.tenantId;
}

/**
 * Já pertence a alguma clínica, ou tem convite pendente? Devolve o tenant.
 *
 * Chamado pela própria página de onboarding antes de renderizar o formulário, e
 * de novo pelo `completeOnboarding` — a segunda vez cobre quem chegou ao envio
 * por outro caminho.
 */
export async function joinFromInviteIfAny(): Promise<string | null> {
  const { userId } = await auth();
  if (!userId) return null;

  // `active: true` não é detalhe: sem ele, quem foi removido da equipe ainda
  // era encontrado aqui, mandado para /dashboard, recusado pelo layout (que
  // exige acesso ativo), mandado de volta para cá — e o navegador desistia com
  // ERR_TOO_MANY_REDIRECTS em vez de dizer que o acesso acabou.
  const meu = await prisma.user.findFirst({
    where: { clerkUserId: userId, active: true },
    select: { tenantId: true, email: true },
  });
  if (meu) {
    // Já está dentro, mas pode existir um convite pendente para esta mesma
    // clínica — foi convidado e entrou por outro caminho, ou foi cadastrado à
    // mão depois. Fechar aqui evita a tela de Equipe dizer "aguardando
    // resposta" de alguém que já está trabalhando.
    await prisma.invitation.updateMany({
      where: { tenantId: meu.tenantId, email: meu.email.toLowerCase(), status: 'PENDING' },
      data: { status: 'ACCEPTED', acceptedAt: new Date() },
    });
    return meu.tenantId;
  }

  const clerk = await clerkClient();
  const u = await clerk.users.getUser(userId);

  // Mesmo e-mail confirmado, código novo no Clerk (troca da instância de
  // desenvolvimento para a de produção, ou conta recriada): volta para a clínica dela.
  const religada = await relinkByVerifiedEmail(
    userId,
    u.emailAddresses.filter((e) => e.verification?.status === 'verified').map((e) => e.emailAddress),
    async (antigo) => {
      try {
        await clerk.users.getUser(antigo);
        return true;
      } catch (e) {
        // Só "não encontrado" libera; qualquer outro erro conta como existente.
        return (e as { status?: number }).status !== 404;
      }
    },
  );
  if (religada) return religada;

  // Só o e-mail principal, e só se o Clerk o verificou — como no religamento
  // acima. Sem isso, quem criasse conta com o e-mail convidado sem confirmá-lo
  // entrava na clínica com o perfil do convite.
  const principal = u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId);
  const emailPrincipal = principal?.verification?.status === 'verified' ? principal.emailAddress : null;

  return acceptPendingInvite(
    userId,
    emailPrincipal,
    u.publicMetadata as Record<string, unknown> | undefined,
  );
}

/**
 * Esta conta já teve acesso a uma clínica e foi removida?
 *
 * Sem isto, quem é removido cai direto no formulário de "crie sua clínica" —
 * uma tela que não explica nada para quem só quer entender por que perdeu o
 * acesso, e que ainda por cima convida a abrir uma clínica vazia por engano.
 *
 * A busca é por `previousClerkUserId` porque a remoção libera o `clerkUserId`
 * para o e-mail poder ser reconvidado.
 */
export async function acessoEncerrado(): Promise<{ clinica: string; em: Date | null } | null> {
  const { userId } = await auth();
  if (!userId) return null;

  const linha = await prisma.user.findFirst({
    where: { previousClerkUserId: userId, active: false },
    orderBy: { deactivatedAt: 'desc' },
    select: { deactivatedAt: true, tenant: { select: { name: true } } },
  });
  if (!linha) return null;

  return { clinica: linha.tenant.name, em: linha.deactivatedAt };
}

/** Categorias e procedimentos com que a clínica nova começa (lib/segment.ts). */
async function seedCatalog(tx: Prisma.TransactionClient, tenantId: string, segment: Segment) {
  for (const c of initialCatalog(segment)) {
    const categoria = await tx.procedureCategory.create({
      data: { tenantId, name: c.name, color: c.color, isDefault: true },
      select: { id: true },
    });
    if (!c.procedures.length) continue;
    await tx.procedure.createMany({
      data: c.procedures.map((p) => ({ tenantId, categoryId: categoria.id, name: p.name, durationMinutes: p.minutes, basePrice: 0, segment })),
    });
  }
}

export async function completeOnboarding(
  _prev: OnboardingState | null,
  formData: FormData,
): Promise<OnboardingState> {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  // Convidado entra na clínica que o chamou; só quem não tem convite abre uma
  // clínica nova. Vem antes de validar o formulário porque o convidado nunca
  // preencheu nome de clínica nenhum.
  const jaTem = await joinFromInviteIfAny();
  if (jaTem) {
    // Clínica só com o CRM não tem início na agenda.
    const sub = await prisma.subscription.findUnique({ where: { tenantId: jaTem }, select: { clinicEnabled: true, complimentary: true } });
    return { success: true, tenantId: jaTem, home: sub && !sub.clinicEnabled && !sub.complimentary ? '/crm' : '/dashboard' };
  }

  const raw = {
    name: formData.get('name'),
    document: formData.get('document') || undefined,
    phone: formData.get('phone') || undefined,
  };

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }

  const { name, document, phone } = parsed.data;

  // O tipo decide o que a clínica vê: sem resposta, não segue (o formulário já
  // pede, mas quem confere é o servidor). Com a bandeira desligada a pergunta
  // não existe e a clínica nasce em Odontologia, como sempre foi.
  const perguntaTipo = clinicTypeAtSignUp();
  const segment: Segment | null = perguntaTipo ? parseSegment(formData.get('segment')) : 'ODONTOLOGIA';
  if (!segment) return { success: false, errors: { segment: ['Escolha o tipo da sua clínica.'] } };
  const slug = await uniqueSlug(slugify(name));

  // O plano do teste: o que a pessoa marcou (vindo do site ou trocado aqui).
  // Inválido ou fora de venda cai no padrão — o teste começa do mesmo jeito.
  const tier = parseTier(formData.get('tier')) ?? DEFAULT_CHOICE.tier;
  const plano = await prisma.plan.findUnique({ where: { tier } });
  const escolhido = parseProduct(formData.get('product')) ?? DEFAULT_CHOICE.product;
  const product = plano && productAvailable(plano, escolhido) ? escolhido : 'AGENDA';
  const modulos = modulesOf(product);

  const clerk = await clerkClient();
  const clerkUser = await clerk.users.getUser(userId);

  // Tudo junto: se uma parte falhar, nada fica pela metade. Uma tentativa
  // anterior que caiu no meio (de antes desta versão) deixou a clínica sem a
  // pessoa: ela é reaproveitada, senão o `clerkOrgId` único travaria toda nova
  // tentativa com "erro inesperado".
  const clerkOrgId = `user_${userId}`;
  const trialEndsAt = trialEndFrom(new Date());
  const tenant = await prisma.$transaction(async (tx) => {
    const sobra = await tx.tenant.findUnique({ where: { clerkOrgId }, select: { id: true } });
    const t =
      sobra ??
      (await tx.tenant.create({
        data: {
          clerkOrgId,
          name,
          slug,
          document: document ?? null,
          phone: phone ?? null,
          segment,
          // Clínica nova começa com a recepção sem prontuário clínico; o dono abre
          // em Configurações › Privacidade se precisar (lib/privacy-settings.ts).
          settings: { privacy: { ...NEW_CLINIC_PRIVACY } },
        },
        select: { id: true },
      }));

    const pessoa = await tx.user.findUnique({ where: { clerkUserId: userId }, select: { id: true } });
    if (!pessoa) {
      await tx.user.create({
        data: {
          tenantId: t.id,
          clerkUserId: userId,
          name: `${clerkUser.firstName ?? ''} ${clerkUser.lastName ?? ''}`.trim() || 'Proprietário',
          email: clerkUser.emailAddresses[0]?.emailAddress ?? '',
          role: 'OWNER',
          // Com o CRM no plano, quem abriu a clínica já entra nele.
          crmSeat: modulos.crmEnabled,
        },
      });
    }

    // Começa no teste grátis do plano escolhido: TRIAL_DAYS, sem cartão. Sem
    // assinar até o fim, fica só leitura (os dados ficam) — tudo lido das datas
    // por resolveAccess, mesmo que nenhuma rotina rode.
    await tx.subscription.upsert({
      where: { tenantId: t.id },
      update: {},
      create: {
        tenantId: t.id,
        tier,
        // O prazo visto na vitrine, se veio de lá; a clínica confirma (ou troca)
        // na hora de assinar. Ninguém é cobrado por isto.
        termMonths: parseTerm(formData.get('term')) ?? MIN_TERM,
        status: 'TRIALING',
        trialEndsAt,
        currentPeriodEnd: trialEndsAt,
        ...modulos,
      },
    });

    // Catálogo inicial do tipo escolhido, sem preço: a clínica completa os valores.
    if (perguntaTipo) {
      // Clínica reaproveitada de uma tentativa que caiu: vale o tipo escolhido agora.
      if (sobra) await tx.tenant.update({ where: { id: t.id }, data: { segment } });
      const jaTem = sobra ? await tx.procedureCategory.count({ where: { tenantId: t.id } }) : 0;
      if (modulos.clinicEnabled && !jaTem) await seedCatalog(tx, t.id, segment);
    }
    return t;
  });

  await clerk.users.updateUserMetadata(userId, {
    publicMetadata: { tenantId: tenant.id, onboardingComplete: true },
  });

  return { success: true, tenantId: tenant.id, home: modulos.clinicEnabled ? '/dashboard' : '/crm' };
}
