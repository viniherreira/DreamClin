import Link from 'next/link';
import { notFound } from 'next/navigation';
import { centralAccess } from '@/flow/acesso';
import { listActions, listAgents, listApprovals } from '@/flow/central';
import { estado, frase, permissoes, resumoPedido } from '@/flow/frases';
import { nomesDe } from '@/flow/nomes';
import { pendingFor } from '@/flow/panel';
import { currentAccess } from '@/lib/guard';
import { CLINIC_TZ } from '@/lib/tz';
import { Atividade } from './_components/atividade';
import { Desconectar } from './_components/desconectar';
import { ListaAgentes } from './_components/lista-agentes';
import { Pedidos } from './_components/pedidos';

export const metadata = { title: 'Agentes · DreamClin' };
export const dynamic = 'force-dynamic';

const ABAS = [
  { id: 'pedidos', nome: 'Pedidos' },
  { id: 'atividade', nome: 'Atividade' },
  { id: 'agentes', nome: 'Agentes' },
] as const;

type Aba = (typeof ABAS)[number]['id'];

/** Instante real, no relógio da clínica. */
const instante = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: CLINIC_TZ,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(iso))
    .replace(', ', ' ');

/** O corpo da aba. Em Pedidos, diz também quantos há: a lista do Flow é a verdade. */
async function conteudo(
  aba: Aba,
  tenantId: string,
  accountId: string,
  depois?: string,
): Promise<{ corpo: React.ReactNode; pedidos?: number }> {
  if (aba === 'atividade') {
    const { data, has_more } = await listActions(accountId, depois);
    const nomes = await nomesDe(tenantId, data);
    const corpo = (
      <Atividade
        linhas={data.map((a) => {
          const { rotulo, tom } = estado(a);
          return {
            id: a.id,
            hora: instante(a.created_at),
            frase: frase(a, nomes),
            agente: a.agent.name ?? 'Agente',
            estado: rotulo,
            tom,
          };
        })}
        proxima={has_more ? (data.at(-1)?.id ?? null) : null}
      />
    );
    return { corpo };
  }
  if (aba === 'agentes') {
    const { agents, tools } = await listAgents(accountId);
    const daClinica = tools.filter((t) => t.name.startsWith('dreamclin.'));
    const corpo = (
      <ListaAgentes
        agentes={agents.map((a) => ({
          id: a.id,
          nome: a.name,
          ativo: a.status === 'active',
          ...permissoes(a, daClinica),
        }))}
      />
    );
    return { corpo };
  }
  const pedidos = await listApprovals(accountId);
  const nomes = await nomesDe(
    tenantId,
    pedidos.map((p) => p.action),
  );
  const corpo = (
    <Pedidos
      pedidos={pedidos.map((p) => ({
        id: p.id,
        agente: p.action.agent.name ?? 'Agente',
        ...resumoPedido(p.action, nomes),
        motivo: p.action.reason,
        prazo: `vence ${instante(p.expires_at)}`,
      }))}
    />
  );
  return { corpo, pedidos: pedidos.length };
}

export default async function AgentesPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string; depois?: string }>;
}) {
  const [access, quem, params] = await Promise.all([centralAccess(), currentAccess(), searchParams]);
  if (!access || !quem) notFound();
  const aba: Aba = ABAS.find((a) => a.id === params.aba)?.id ?? 'pedidos';

  let aberta: Awaited<ReturnType<typeof conteudo>> | null = null;
  try {
    aberta = await conteudo(aba, access.tenantId, access.accountId, params.depois);
  } catch (error) {
    console.error('[flow] não deu para abrir a central', error instanceof Error ? error.message : error);
  }
  const corpo = aberta?.corpo;
  const pendentes = aberta?.pedidos ?? (await pendingFor(access.tenantId, quem.role));

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agentes</h1>
          <p className="mt-1 text-sm text-muted-foreground">O que os agentes de IA fazem na agenda, e o que esperam de você.</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${corpo ? 'border-success/40 bg-success/10' : 'border-destructive/40 bg-destructive/10'}`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${corpo ? 'bg-success' : 'bg-destructive'}`} />
          {corpo ? 'riaflo conectado' : 'riaflo sem resposta'}
        </span>
      </header>

      <nav aria-label="Seções da central de agentes" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={a.id === 'pedidos' ? '/agentes' : `/agentes?aba=${a.id}`}
            aria-current={a.id === aba ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring ${
              a.id === aba ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {a.nome}
            {a.id === 'pedidos' && pendentes > 0 && (
              <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">
                {pendentes}
                <span className="sr-only"> esperando</span>
              </span>
            )}
          </Link>
        ))}
      </nav>

      {corpo ?? (
        <div role="alert" className="rounded-xl border border-border bg-surface px-5 py-10 text-center">
          <p className="font-medium">Não deu para falar com o riaflo</p>
          <p className="mt-1 text-sm text-muted-foreground">O resto do sistema segue normal.</p>
          <Link href={aba === 'pedidos' ? '/agentes' : `/agentes?aba=${aba}`} className="btn-outline btn-md mt-4">
            Tentar de novo
          </Link>
        </div>
      )}

      {quem.role === 'OWNER' && <Desconectar />}
    </div>
  );
}
