import { SITUACAO_LABEL, type ClinicView, type MonthCount, type Situacao } from '@/lib/platform-stats';
import { PRODUCT_INFO, type Tier } from '@/lib/products';

/**
 * Pedaços de tela do painel admin, usados na visão geral e na ficha da clínica.
 * Superfícies neutras do DreamClin; a cor fica no ponto de situação e no teal,
 * que marca só o que importa.
 */

export const TIER_LABEL: Record<Tier, string> = { ESSENCIAL: 'Essencial', PROFISSIONAL: 'Profissional', CLINICA: 'Clínica' };

/** A cor do ponto de cada situação, só com os tokens do sistema. */
export const SITUACAO_DOT: Record<Situacao, string> = {
  pagante: 'bg-success',
  em_aberto: 'bg-warning',
  teste: 'bg-primary',
  teste_encerrado: 'bg-destructive',
  suspensa: 'bg-destructive',
  cancelada: 'bg-muted-foreground/40',
  cortesia: 'bg-heading',
  sem_plano: 'bg-muted-foreground/40',
};

export const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export const dataBR = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });

export const dataLonga = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long', year: 'numeric' });

export function haQuanto(d: Date | null, now: Date): string {
  if (!d) return 'nunca';
  const dias = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'ontem';
  if (dias < 30) return `há ${dias} dias`;
  return dataBR.format(d);
}

export function planoDe(c: ClinicView): string {
  if (!c.product || !c.subscription) return '—';
  return `${PRODUCT_INFO[c.product].name} · ${TIER_LABEL[c.subscription.tier]}`;
}

export const pct = (n: number, de: number) => (de ? `${Math.round((n / de) * 100)}%` : '—');

export function Dot({ className }: { className: string }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${className}`} aria-hidden="true" />;
}

/** A situação da clínica: o ponto e o nome, sem pílula colorida. */
export function Badge({ situacao }: { situacao: Situacao }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm">
      <Dot className={SITUACAO_DOT[situacao]} />
      {SITUACAO_LABEL[situacao]}
    </span>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-border bg-surface shadow-card ${className}`}>{children}</div>;
}

/** O número que abre a página: maior, e o único com o teal. */
export function LeadStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="flex flex-col justify-between gap-6 p-6">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div>
        <p className="text-4xl font-medium tabular-nums tracking-tight text-primary">{value}</p>
        {hint && <p className="mt-2 text-sm text-muted-foreground">{hint}</p>}
      </div>
    </Card>
  );
}

export function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="flex flex-col justify-between gap-4 p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div>
        <p className="text-2xl font-medium tabular-nums tracking-tight text-heading">{value}</p>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
    </Card>
  );
}

export function Section({
  title,
  meta,
  action,
  children,
  className = '',
  id,
}: {
  title: string;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`rounded-xl border border-border bg-surface p-5 shadow-card ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-medium text-heading">
          {title}
          {meta !== undefined && <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">{meta}</span>}
        </h2>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Cabeçalho de tabela: pequeno, no tom secundário. */
export const TH = 'whitespace-nowrap pb-2 text-xs font-normal text-muted-foreground';

export function Funil({ passos }: { passos: { label: string; n: number }[] }) {
  const topo = Math.max(1, passos[0]?.n ?? 1);
  return (
    <ol className="space-y-4">
      {passos.map((p, i) => (
        <li key={p.label} className="text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span>{p.label}</span>
            <span className="tabular-nums">
              {p.n}
              <span className="ml-2 inline-block w-10 text-right font-mono text-xs text-muted-foreground">{pct(p.n, topo)}</span>
            </span>
          </div>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
            <span
              className={`block h-full rounded-full ${i === passos.length - 1 ? 'bg-primary' : 'bg-border-strong'}`}
              style={{ width: `${(p.n / topo) * 100}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Quantas clínicas o DreamClin tem ao fim de cada mês: uma linha teal, com as
 * novas do mês embaixo. O acumulado sai do total de hoje menos as criadas
 * depois, então não depende de uma consulta a mais.
 */
export function GrowthChart({ meses, total }: { meses: MonthCount[]; total: number }) {
  const novasNoPeriodo = meses.reduce((s, m) => s + m.count, 0);
  let acumulado = total - novasNoPeriodo;
  const pontos = meses.map((m) => {
    acumulado += m.count;
    return { ...m, total: acumulado };
  });
  const minimo = Math.min(...pontos.map((p) => p.total), total);
  const base = Math.max(0, Math.floor(minimo * 0.8));
  const teto = Math.max(base + 1, Math.ceil(total * 1.1));
  const y = (v: number) => 100 - ((v - base) / (teto - base)) * 100;
  const x = (i: number) => ((i + 0.5) / pontos.length) * 100;
  const linha = pontos.map((p, i) => `${x(i)},${y(p.total)}`).join(' ');
  const area = `${x(0)},100 ${linha} ${x(pontos.length - 1)},100`;
  const ultimo = pontos.length - 1;

  return (
    <figure>
      <figcaption className="sr-only">
        Clínicas ao fim de cada mês: {pontos.map((p) => `${p.label}, ${p.total} (${p.count} novas)`).join('; ')}
      </figcaption>
      <div className="relative h-48" aria-hidden="true">
        {[0, 1, 2, 3].map((g) => (
          <span key={g} className="absolute inset-x-0 border-t border-border" style={{ top: `${(g / 3) * 100}%` }} />
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <polygon points={area} className="fill-primary/[0.07]" />
          <polyline
            points={linha}
            fill="none"
            vectorEffect="non-scaling-stroke"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            className="stroke-primary"
          />
        </svg>
        {pontos.map((p, i) => (
          <div
            key={p.month}
            className="absolute flex -translate-x-1/2 translate-y-1/2 flex-col items-center"
            style={{ left: `${x(i)}%`, bottom: `${100 - y(p.total)}%` }}
          >
            <span
              className={`absolute bottom-3 whitespace-nowrap font-mono text-xs tabular-nums ${
                i === ultimo ? 'font-medium text-primary' : 'text-muted-foreground'
              }`}
            >
              {p.total}
            </span>
            <span className={`h-2.5 w-2.5 rounded-full border-2 border-primary ${i === ultimo ? 'bg-primary' : 'bg-surface'}`} />
          </div>
        ))}
      </div>
      <div className="mt-3 grid" style={{ gridTemplateColumns: `repeat(${pontos.length}, minmax(0, 1fr))` }}>
        {pontos.map((p, i) => (
          <div key={p.month} className="text-center">
            <p className={`text-xs ${i === ultimo ? 'text-foreground' : 'text-muted-foreground'}`}>{p.label}</p>
            <p className="font-mono text-xs tabular-nums text-muted-foreground">+{p.count}</p>
          </div>
        ))}
      </div>
    </figure>
  );
}
