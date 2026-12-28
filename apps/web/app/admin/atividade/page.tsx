import Link from 'next/link';
import { requirePlatformAdmin } from '@/lib/platform-admin-server';
import { ADMIN_ACTION_LABEL, loadAdminActivity } from '@/lib/platform-stats-server';
import { Card, Dot, PageHeader, PAGINA, Pagination } from '../_ui';

export const metadata = { title: 'Atividade' };

const POR_PAGINA = 30;

const quando = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const diaLongo = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

// Quem mexe no dinheiro ou no acesso fica marcado; nota é só registro.
const DOT: Record<string, string> = {
  ADMIN_COMPLIMENTARY_GRANTED: 'bg-primary',
  ADMIN_COMPLIMENTARY_REMOVED: 'bg-warning',
  ADMIN_TRIAL_EXTENDED: 'bg-primary',
  ADMIN_CRM_ENABLED: 'bg-primary',
  ADMIN_CRM_DISABLED: 'bg-warning',
  ADMIN_NOTE_ADDED: 'bg-border-strong',
  ADMIN_NOTE_DELETED: 'bg-border-strong',
};

function detalhe(action: string, meta: Record<string, unknown>): string | null {
  if (action === 'ADMIN_TRIAL_EXTENDED' && typeof meta.days === 'number') return `${meta.days} dias a mais de teste`;
  if (action === 'ADMIN_COMPLIMENTARY_GRANTED' && typeof meta.note === 'string') return meta.note;
  if (action === 'ADMIN_NOTE_DELETED' && typeof meta.body === 'string') return `"${meta.body.length > 140 ? `${meta.body.slice(0, 140)}…` : meta.body}"`;
  return null;
}

/**
 * O registro de tudo o que o painel mudou nas clínicas: quem fez, quando e em
 * qual clínica. Vem do registro de auditoria de cada clínica.
 */
export default async function AtividadePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // De novo aqui, e não só no layout (renderização parcial do Next).
  await requirePlatformAdmin();
  const sp = await searchParams;
  const um = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? '';
  };
  const acao = Object.hasOwn(ADMIN_ACTION_LABEL, um('acao')) ? um('acao') : null;
  const paginaPedida = Math.max(1, Number.parseInt(um('pagina'), 10) || 1);
  const { total, itens, porTipo } = await loadAdminActivity({ action: acao, page: paginaPedida, perPage: POR_PAGINA });
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const totalGeral = Object.values(porTipo).reduce((t, n) => t + n, 0);
  const href = (muda: { acao?: string | null; pagina?: number }) => {
    const p = new URLSearchParams();
    const a = muda.acao === undefined ? acao : muda.acao;
    if (a) p.set('acao', a);
    const pg = muda.pagina ?? 1;
    if (pg > 1) p.set('pagina', String(pg));
    const s = p.toString();
    return `/admin/atividade${s ? `?${s}` : ''}`;
  };

  // Agrupa por dia, do mais recente ao mais antigo.
  const dias: { dia: string; itens: typeof itens }[] = [];
  for (const it of itens) {
    const dia = diaLongo.format(it.createdAt);
    const ultimo = dias[dias.length - 1];
    if (ultimo?.dia === dia) ultimo.itens.push(it);
    else dias.push({ dia, itens: [it] });
  }

  return (
    <div className={PAGINA}>
      <PageHeader
        title="Atividade"
        crumbs={[{ href: '/admin', label: 'Painel' }]}
        description="Tudo o que o painel mudou nas clínicas, de quem cuida do DreamClin"
      />

      <div className="grid items-start gap-6 lg:grid-cols-[240px_1fr]">
        <nav aria-label="Filtrar por ação" className="flex gap-1 overflow-x-auto lg:flex-col">
          <Filtro href={href({ acao: null })} ativo={!acao} label="Todas as ações" n={totalGeral} />
          {Object.entries(ADMIN_ACTION_LABEL).map(([k, label]) => (
            <Filtro key={k} href={href({ acao: k })} ativo={acao === k} label={label} n={porTipo[k] ?? 0} dot={DOT[k]} />
          ))}
        </nav>

        <Card className="overflow-hidden">
          {itens.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <p className="text-sm font-medium">Nada registrado{acao ? ' com essa ação' : ''}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                As ações da ficha de cada clínica (cortesia, teste, CRM e notas) aparecem aqui
              </p>
            </div>
          ) : (
            dias.map((d) => (
              <section key={d.dia} aria-label={d.dia}>
                <h2 className="border-b border-border bg-surface-alt/50 px-5 py-2 text-xs text-muted-foreground first-letter:uppercase">
                  {d.dia}
                </h2>
                <ul className="divide-y divide-border">
                  {d.itens.map((it) => {
                    const extra = detalhe(it.action, it.metadata);
                    return (
                      <li key={it.id} className="flex items-start gap-3 px-5 py-3">
                        <span className="mt-1.5">
                          <Dot className={DOT[it.action] ?? 'bg-border-strong'} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm">
                            <span className="font-medium">{ADMIN_ACTION_LABEL[it.action] ?? it.action}</span>
                            <span className="text-muted-foreground"> em </span>
                            <Link href={`/admin/clinicas/${it.tenantId}`} className="font-medium hover:underline">
                              {it.clinicName}
                            </Link>
                          </p>
                          {extra && <p className="mt-0.5 break-words text-sm text-muted-foreground">{extra}</p>}
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {typeof it.metadata.by === 'string' ? it.metadata.by : 'admin'}
                          </p>
                        </div>
                        <time
                          dateTime={it.createdAt.toISOString()}
                          className="whitespace-nowrap pt-0.5 font-mono text-xs tabular-nums text-muted-foreground"
                        >
                          {quando.format(it.createdAt).split(', ')[1] ?? quando.format(it.createdAt)}
                        </time>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
          <Pagination
            pagina={Math.min(paginaPedida, paginas)}
            paginas={paginas}
            total={total}
            porPagina={POR_PAGINA}
            href={(p) => href({ pagina: p })}
          />
        </Card>
      </div>
    </div>
  );
}

function Filtro({ href, ativo, label, n, dot }: { href: string; ativo: boolean; label: string; n: number; dot?: string }) {
  return (
    <Link
      href={href}
      aria-current={ativo ? 'page' : undefined}
      className={`flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
        ativo ? 'bg-surface font-medium text-heading shadow-card' : 'text-muted-foreground hover:bg-surface hover:text-foreground'
      }`}
    >
      {dot ? <Dot className={dot} /> : <span className="w-2" aria-hidden="true" />}
      <span className="flex-1">{label}</span>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{n}</span>
    </Link>
  );
}
