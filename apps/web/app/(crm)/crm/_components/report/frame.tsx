'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useTransition } from '@/components/use-transition';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Printer, RefreshCw } from 'lucide-react';

/**
 * O topo das telas de números: título, período e filtros numa linha só, acima
 * de tudo o que eles mudam. Ao trocar o período, a tela anterior fica no lugar,
 * mais clara, até a nova chegar: sem piscar e sem pular.
 */
export function ReportFrame({
  title,
  basePath,
  periods,
  period,
  defaultPeriod,
  params = {},
  selects = [],
  refresh,
  updatedAt,
  tabs,
  printable = false,
  children,
}: {
  title: string;
  /** Abas ao lado do título (ex.: Meta e Google em Anúncios). */
  tabs?: { href: string; label: string; active: boolean; icon?: ReactNode }[];
  basePath: string;
  periods: { key: string; label: string }[];
  period: string;
  defaultPeriod: string;
  /** Outros filtros que estão valendo, para manter ao trocar o período. */
  params?: Record<string, string>;
  /** Filtros em lista (ex.: conta e campanha). `resets`: os filtros que voltam para "todos" quando este muda. */
  selects?: { name: string; label: string; all: string; value: string; options: { id: string; name: string }[]; resets?: string[] }[];
  /** Busca os números de novo (derruba o cache). */
  refresh?: () => Promise<{ ok: true } | { ok: false; message: string }>;
  /** "Atualizado às 14:32". */
  updatedAt?: string;
  /** Mostra o botão Imprimir (a folha sai no tema claro, sem os filtros). */
  printable?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState('');

  const ir = (next: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, periodo: period, ...next })) {
      if (v && !(k === 'periodo' && v === defaultPeriod)) q.set(k, v);
    }
    const s = q.toString();
    start(() => router.push(s ? `${basePath}?${s}` : basePath, { scroll: false }));
  };

  // Na folha, sempre o tema claro: o escuro gasta tinta e some no papel.
  useEffect(() => {
    if (!printable) return;
    const c = document.documentElement.classList;
    let antes: string[] | null = null;
    const claro = () => {
      if (!c.contains('dark')) return;
      antes = ['dark', 'crm-navy', 'crm-light'].filter((k) => c.contains(k));
      c.remove('dark', 'crm-navy');
      c.add('crm-light');
    };
    const volta = () => {
      if (!antes) return;
      c.remove('crm-light');
      c.add(...antes);
      antes = null;
    };
    window.addEventListener('beforeprint', claro);
    window.addEventListener('afterprint', volta);
    return () => {
      window.removeEventListener('beforeprint', claro);
      window.removeEventListener('afterprint', volta);
      volta();
    };
  }, [printable]);

  const periodo = periods.find((p) => p.key === period)?.label;
  const aba = tabs?.find((t) => t.active)?.label;

  const atualizar = () =>
    start(async () => {
      setErro('');
      const r = await refresh!();
      if (!r.ok) return setErro(r.message);
      router.refresh();
    });

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-border bg-surface px-4 py-3 sm:px-6 print:hidden">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-3">
          <h1 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="viz-ping absolute inset-0 rounded-full bg-primary" />
              <span className="relative h-2 w-2 rounded-full bg-primary" />
            </span>
            {title}
          </h1>
          {tabs && tabs.length > 1 && (
            <nav aria-label={`${title}: canal`} className="segmented">
              {tabs.map((t) => (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-current={t.active ? 'page' : undefined}
                  className="segmented-item inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {t.icon}
                  {t.label}
                </Link>
              ))}
            </nav>
          )}
          <div role="group" aria-label="Período" className="segmented -mx-1 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {periods.map((p) => (
              <button
                key={p.key}
                type="button"
                aria-pressed={p.key === period}
                onClick={() => p.key !== period && ir({ periodo: p.key })}
                className="segmented-item whitespace-nowrap"
              >
                {p.label}
              </button>
            ))}
          </div>
          {selects
            .filter((sel) => sel.options.length > 0)
            .map((sel) => (
              <label key={sel.name} className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="sr-only sm:not-sr-only">{sel.label}</span>
                <select
                  value={sel.value}
                  onChange={(e) => ir({ [sel.name]: e.target.value, ...Object.fromEntries((sel.resets ?? []).map((k) => [k, ''])) })}
                  aria-label={sel.label}
                  className="h-8 max-w-[14rem] rounded-lg border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <option value="">{sel.all}</option>
                  {sel.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          {(updatedAt || refresh || printable) && (
            <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              {updatedAt && <span className="font-mono text-[11px] tabular-nums">{updatedAt}</span>}
              {printable && (
                <button type="button" onClick={() => window.print()} disabled={pending} className="btn-outline btn-sm">
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Imprimir
                </button>
              )}
              {refresh && (
                <button type="button" onClick={atualizar} disabled={pending} className="btn-outline btn-sm">
                  <RefreshCw className={`h-3.5 w-3.5 ${pending ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                  Atualizar
                </button>
              )}
            </div>
          )}
        </div>
        {erro && (
          <p role="alert" className="mx-auto mt-2 w-full max-w-[1400px] text-sm text-destructive">
            {erro}
          </p>
        )}
      </div>
      <div
        aria-busy={pending}
        className={`viz-stage flex-1 px-4 py-5 transition-opacity duration-200 sm:px-6 sm:py-6 print:p-0 ${pending ? 'opacity-60' : ''}`}
      >
        <div className="mx-auto w-full max-w-[1400px] space-y-5">
          {printable && (
            // Folha deitada: os gráficos ficam lado a lado como na tela e a tabela cabe inteira.
            <style media="print">{'@page { size: A4 landscape; margin: 10mm; }'}</style>
          )}
          {printable && (
            <div className="hidden border-b border-border pb-3 print:block">
              <h1 className="text-xl font-semibold tracking-tight">
                {title}
                {aba ? ` · ${aba}` : ''}
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[periodo, updatedAt].filter(Boolean).join(' · ')}
              </p>
            </div>
          )}
          {children}
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {pending ? 'Carregando os números…' : ''}
      </p>
    </div>
  );
}

/** O esqueleto das telas de números, no formato real, para o primeiro carregamento. */
export function ReportSkeleton({ title, tiles = 5 }: { title: string; tiles?: number }) {
  const bloco = 'viz-card animate-pulse motion-reduce:animate-none';
  return (
    <div className="flex min-h-full flex-col" aria-busy="true">
      <div className="border-b border-border bg-surface px-4 py-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-[1400px] items-center gap-4">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          <span className="h-8 w-72 max-w-[50%] animate-pulse rounded-lg bg-surface-alt motion-reduce:animate-none" />
        </div>
      </div>
      <div className="viz-stage flex-1 px-4 py-5 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-[1400px] space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            {Array.from({ length: tiles }, (_, i) => (
              <div key={i} className={`${bloco} h-[132px] ${i === 0 ? 'col-span-2' : ''}`} />
            ))}
          </div>
          <div className="grid gap-5 lg:grid-cols-5">
            <div className={`${bloco} h-80 lg:col-span-2`} />
            <div className={`${bloco} h-80 lg:col-span-3`} />
          </div>
          <div className={`${bloco} h-64`} />
        </div>
      </div>
      <p role="status" className="sr-only">
        Carregando os números…
      </p>
    </div>
  );
}
