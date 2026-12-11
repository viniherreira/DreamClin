import { prisma } from '@clinicaiq/db';
import { notFound } from 'next/navigation';
import { Logo } from '@/components/logo';
import { flowConfig } from '@/flow/config';
import { lerPedido, pilotoLiberado } from '@/flow/oauth';
import { currentAccess } from '@/lib/guard';
import { Decisao } from './decisao';

export const metadata = { title: 'Conectar ao riaflo', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

function Cartao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <main id="main-content" className="flex min-h-[100dvh] items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-surface p-6">
        <Logo size="sm" />
        <h1 className="text-xl font-semibold tracking-tight">{titulo}</h1>
        {children}
      </div>
    </main>
  );
}

const texto = 'text-sm text-muted-foreground';

/** Onde o painel do riaflo manda a pessoa. Protegida pelo Clerk. */
export default async function ConectarPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const config = flowConfig();
  if (!config) notFound();
  const params = await searchParams;
  if (!lerPedido(params, config)) {
    return (
      <Cartao titulo="Pedido de conexão inválido">
        <p className={texto}>Nada foi conectado. Volte ao riaflo e comece de novo em Conexões.</p>
      </Cartao>
    );
  }

  const access = await currentAccess();
  const proprietario = access?.role === 'OWNER';
  const liberada = proprietario && (await pilotoLiberado(access.tenantId));
  const clinica =
    access && (await prisma.tenant.findUnique({ where: { id: access.tenantId }, select: { name: true } }));

  if (!liberada) {
    return (
      <Cartao titulo="Não dá para conectar">
        <p className={texto}>
          {!access
            ? 'Esta conta não está em nenhuma clínica do DreamClin.'
            : !proprietario
              ? 'Só o proprietário da clínica pode conectar ao riaflo.'
              : 'Os agentes de IA ainda não estão liberados para esta clínica. Fale com o suporte.'}
        </p>
        <Decisao params={params} podeAutorizar={false} />
      </Cartao>
    );
  }

  return (
    <Cartao titulo={`Conectar ${clinica?.name} ao riaflo?`}>
      <div className={`space-y-2 ${texto}`}>
        <p>Pelo riaflo, os agentes de IA que você criar poderão:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>consultar a agenda e os pacientes (nome e horários);</li>
          <li>consultar recebimentos, orçamentos, valores em aberto e leads;</li>
          <li>pedir para marcar, remarcar, confirmar ou cancelar horários, conforme as regras que você definir.</li>
        </ul>
        <p>O modelo de IA processa esses dados fora do Brasil. Você pode desconectar quando quiser.</p>
      </div>
      <Decisao params={params} podeAutorizar />
    </Cartao>
  );
}
