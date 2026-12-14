import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireCrm } from '@/crm/guard';
import { boardColumnStats, loadBoardLeads, parseFilters, tagCounts, type ColumnStats } from '@/crm/board-data';
import { hasPeriod } from '@/crm/period';
import { clinicToday } from '@/lib/tz';
import { loadCrmBasics } from '@/crm/page-data';
import { classifyPending } from '@/crm/conversations';
import { Board } from '../_components/board';
import { after } from 'next/server';
import { backfillOriginsSometimes, originFilterOptions } from '@/crm/origin';
import { CrmToolbar } from '../_components/toolbar';
import { PipelineEditor } from '../_components/pipeline-editor';

export const metadata = { title: 'Funil' };

export default async function FunilPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireCrm('crm');
  const sp = await searchParams;
  // Leads fechados não têm coluna no quadro: período de fechamento abre a lista.
  const pedido = parseFilters(sp);
  if (pedido.periodo.field === 'fechado' && hasPeriod(pedido.periodo)) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === 'string' && v && k !== 'editar') q.set(k, v);
    if (!q.get('situacao')) q.set('situacao', 'todos');
    redirect(`/crm/leads?${q.toString()}`);
  }
  const canConfig = ctx.manager;
  // O funil da URL; sem ela, o último aberto; sem nada, o principal.
  const lembrado = (await cookies()).get('crm-funil')?.value;
  const basics = await loadCrmBasics(ctx, { pipelineId: typeof sp.funil === 'string' ? sp.funil : lembrado });
  const funil = basics.current;
  const filters = { ...parseFilters(sp), funil: funil.id };
  // Etapa de outro funil no filtro não vale aqui.
  if (filters.etapa && !funil.columns.some((s) => s.id === filters.etapa)) filters.etapa = '';
  const editando = sp.editar === '1' && canConfig;

  await classifyPending(ctx.db, ctx.tenantId);
  // Cada coluna vem com os primeiros cards; as contas do topo contam todos.
  const [leads, stats, counts, porEtapa, origins] = await Promise.all([
    editando ? Promise.resolve([]) : loadBoardLeads(ctx, filters, funil.columns.map((s) => s.id)),
    editando ? Promise.resolve<Record<string, ColumnStats>>({}) : boardColumnStats(ctx, filters),
    tagCounts(ctx),
    editando
      ? ctx.db.lead.groupBy({
          by: ['stageId'],
          where: { tenantId: ctx.tenantId, stage: { pipelineId: funil.id } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    originFilterOptions(ctx.db),
  ]);
  // A origem dos leads que chegaram antes desta versão, das mensagens de anúncio (no máximo uma vez por hora).
  after(() => backfillOriginsSometimes(ctx.tenantId));

  if (editando) {
    const totais = new Map(porEtapa.map((r) => [r.stageId, r._count._all]));
    return (
      <PipelineEditor
        pipeline={funil}
        allStages={basics.allStages.filter((s) => s.pipelineId === funil.id)}
        leadCounts={Object.fromEntries(totais)}
        otherPipelines={basics.pipelines.filter((p) => p.id !== funil.id).map((p) => ({ id: p.id, name: p.name }))}
        isMain={basics.pipelines[0]?.id === funil.id}
      />
    );
  }

  return (
    <div className="flex h-full flex-col">
      <CrmToolbar
        view="quadro"
        filters={filters}
        tags={basics.tags.map((t) => ({ ...t, count: counts.get(t.id) ?? 0 }))}
        team={basics.team}
        fields={basics.fields}
        origins={origins}
        procedures={basics.procedures}
        meId={ctx.userId}
        summary={funil.columns.reduce(
          (t, c) => ({ count: t.count + (stats[c.id]?.count ?? 0), valueCents: t.valueCents + (stats[c.id]?.valueCents ?? 0) }),
          { count: 0, valueCents: 0 },
        )}
        pipelines={basics.pipelines}
        currentPipeline={funil}
        canConfig={canConfig}
        canExport={ctx.rights.leads.export === 'all'}
        today={clinicToday()}
      />
      <Board
        key={funil.id}
        stages={funil.columns}
        leads={leads}
        stats={stats}
        closedStages={funil.closed}
        lostReasons={basics.lostReasons}
        canDelete={ctx.rights.leads.delete !== 'none'}
      />
    </div>
  );
}
