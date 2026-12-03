import { SITUACAO_LABEL, type ClinicView, type Situacao } from '@/lib/platform-stats';
import { PRODUCT_INFO, type Tier } from '@/lib/products';

/** Pedaços de tela do painel admin, usados na visão geral e na ficha da clínica. */

export const TIER_LABEL: Record<Tier, string> = { ESSENCIAL: 'Essencial', PROFISSIONAL: 'Profissional', CLINICA: 'Clínica' };

export const SITUACAO_TONE: Record<Situacao, string> = {
  pagante: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  em_aberto: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  teste: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  teste_encerrado: 'bg-red-500/10 text-red-700 dark:text-red-400',
  suspensa: 'bg-red-500/10 text-red-700 dark:text-red-400',
  cancelada: 'bg-muted text-muted-foreground',
  cortesia: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  sem_plano: 'bg-muted text-muted-foreground',
};

export const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export const dataBR = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });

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

export function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Section({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-border bg-surface p-5 shadow-card ${className}`}>
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export const pct = (n: number, de: number) => (de ? `${Math.round((n / de) * 100)}%` : '—');

export function Funil({ passos }: { passos: { label: string; n: number }[] }) {
  const topo = Math.max(1, passos[0]?.n ?? 1);
  return (
    <ul className="space-y-2.5">
      {passos.map((p) => (
        <li key={p.label} className="text-sm">
          <div className="flex justify-between gap-2">
            <span>{p.label}</span>
            <span className="tabular-nums text-muted-foreground">
              <span className="font-medium text-foreground">{p.n}</span> · {pct(p.n, topo)}
            </span>
          </div>
          <span className="mt-1 block h-2 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
            <span className="block h-full rounded-full bg-primary" style={{ width: `${(p.n / topo) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Badge({ situacao }: { situacao: Situacao }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${SITUACAO_TONE[situacao]}`}>
      {SITUACAO_LABEL[situacao]}
    </span>
  );
}

