import { redirect } from 'next/navigation';
import { currentUser } from '@clerk/nextjs/server';
import { prisma } from '@clinicaiq/db';
import { DEFAULT_CHOICE, parseProduct, parseTier } from '@/lib/products';
import { clinicTypeAtSignUp } from '@/lib/feature-flags';
import { parseSegment } from '@/lib/segment';
import { parseTerm } from '@/lib/terms';
import { currentIsPlatformAdmin } from '@/lib/platform-admin-server';
import { acessoEncerrado, joinFromInviteIfAny } from './actions';
import { CreateClinicForm, type TrialPlan } from './_components/create-clinic-form';
import { AcessoEncerrado } from './_components/acesso-encerrado';

export const metadata = { title: 'Configure sua clínica' };

/**
 * Três pessoas chegam nesta rota por motivos diferentes.
 *
 * Quem está abrindo a própria clínica preenche o formulário. Quem foi convidado
 * não deveria nem ver esse formulário — já tem uma clínica esperando por ele, e
 * pedir "nome da sua clínica" para a recepcionista é o jeito mais rápido de
 * acabar com duas clínicas vazias e ninguém entendendo por quê.
 *
 * E quem foi removido de uma clínica precisa ler isso em português, não cair num
 * formulário que não explica nada.
 */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const tenantId = await joinFromInviteIfAny();
  if (tenantId) redirect('/dashboard');

  // A conta de quem cuida do DreamClin não abre clínica: vai para o painel.
  if (await currentIsPlatformAdmin()) redirect('/admin');

  // O plano escolhido no site: pela URL de volta do cadastro ou, se ela se
  // perdeu na verificação do e-mail, pelos metadados da conta.
  const sp = await searchParams;
  const meta = ((await currentUser())?.unsafeMetadata ?? {}) as Record<string, unknown>;
  const product = parseProduct(sp.plano) ?? parseProduct(meta.plano) ?? DEFAULT_CHOICE.product;
  const tier = parseTier(sp.tamanho) ?? parseTier(meta.tamanho) ?? DEFAULT_CHOICE.tier;
  // O prazo visto na vitrine (3, 6 ou 12 meses), quando veio de lá.
  const term = parseTerm(sp.prazo) ?? parseTerm(meta.prazo);

  // O tipo da clínica só vem marcado quando o site mandou; senão a pessoa escolhe.
  const askSegment = clinicTypeAtSignUp();
  const segment = parseSegment(sp.segmento) ?? parseSegment(meta.segmento);
  const initial = { product, tier, term, askSegment, segment };

  const plans: TrialPlan[] = await prisma.plan
    .findMany({
      where: { active: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        tier: true,
        name: true,
        maxProfessionals: true,
        monthlyPriceCents: true,
        crmPackagePriceCents: true,
        crmOnlyPriceCents: true,
        crmIncludedSeats: true,
        crmSeatPriceCents: true,
      },
    })
    .catch(() => []);

  const encerrado = await acessoEncerrado();
  if (encerrado) {
    return <AcessoEncerrado clinica={encerrado.clinica} em={encerrado.em} plans={plans} initial={initial} />;
  }

  return <CreateClinicForm plans={plans} initial={initial} />;
}
