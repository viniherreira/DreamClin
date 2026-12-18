import { AlertTriangle, MessageCircle } from 'lucide-react';
import { dayBR } from '@/crm/period';
import { formatUsageCost, serviceQuota, type ServiceUsage } from '@/crm/service-quota';

export type ServiceQuotaUsage = ServiceUsage & {
  /** O dia em que as grátis voltam a zero ("AAAA-MM-DD"). */
  resetsOn: string;
  /** Reenvios automáticos da confirmação neste mês. Nulo com a função desligada. */
  resends: number | null;
};

const n = (v: number) => v.toLocaleString('pt-BR');

const BARRA = { ok: 'bg-primary', near: 'bg-amber-500', over: 'bg-red-500' } as const;

/**
 * As mensagens de atendimento grátis do mês (1.000 por número, regra da Meta):
 * quanto já foi usado, quanto falta e, se acabaram, quanto a Meta já cobrou.
 * Os números são os da Meta (`crm/service-usage.ts`).
 */
export function ServiceQuotaCard({ usage, agenda = true }: { usage: ServiceQuotaUsage; agenda?: boolean }) {
  const q = serviceQuota(usage);
  const custo = formatUsageCost(usage.paidCost, usage.currency);
  const comuns = agenda ? 'as respostas nas conversas, o robô e os avisos da agenda' : 'as respostas nas conversas e o robô';

  return (
    <section aria-labelledby="wa-gratis" className="rounded-xl border border-border bg-surface p-5">
      <h2 id="wa-gratis" className="flex items-center gap-2 text-sm font-semibold">
        <MessageCircle className="h-4 w-4 text-primary" aria-hidden="true" /> Mensagens grátis do mês
      </h2>

      <div className="mt-3 flex items-baseline justify-between gap-3">
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums tracking-tight">{n(q.used)}</span>{' '}
          <span className="text-muted-foreground">de {n(q.limit)} usadas</span>
        </p>
        <p className="text-sm tabular-nums text-muted-foreground">{q.level === 'over' ? 'Acabaram' : `Faltam ${n(q.left)}`}</p>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-surface-alt"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={q.limit}
        aria-valuenow={q.used}
        aria-label="Mensagens grátis usadas neste mês"
      >
        <div className={`h-full rounded-full ${BARRA[q.level]}`} style={{ width: `${q.percent}%` }} />
      </div>

      {q.level === 'near' && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Faltam {n(q.left)} mensagens grátis neste mês. Depois disso a Meta cobra cada mensagem comum entregue, no cartão cadastrado nela.
          </span>
        </p>
      )}
      {q.level === 'over' && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            As {n(q.limit)} grátis deste mês acabaram.{' '}
            {usage.paid > 0
              ? `A Meta já cobrou ${n(usage.paid)} ${usage.paid === 1 ? 'mensagem comum' : 'mensagens comuns'}${custo ? ` (cerca de ${custo})` : ''}, no cartão cadastrado nela.`
              : 'A partir de agora a Meta cobra cada mensagem comum entregue, no cartão cadastrado nela.'}
          </span>
        </p>
      )}

      <p className="mt-3 text-sm text-muted-foreground">
        A Meta dá {n(q.limit)} mensagens comuns por mês para este número. Mensagem comum é tudo o que não é modelo aprovado: {comuns} dentro
        das 24 horas. Voltam a zero em {dayBR(usage.resetsOn)}.
      </p>
      {usage.adFree > 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          Outras {n(usage.adFree)} saíram sem custo pela janela do anúncio e não gastam das grátis.
        </p>
      )}
      {usage.resends !== null && (
        <p className="mt-1 text-sm text-muted-foreground">
          Neste mês {usage.resends === 1 ? 'saiu 1 reenvio' : `saíram ${n(usage.resends)} reenvios`} da confirmação de consulta. Com a conversa aberta nas últimas 24 horas, o reenvio gasta das grátis; fora dela, vai como modelo pago.
        </p>
      )}
      <p className="mt-1 text-sm text-muted-foreground">
        Sem forma de pagamento cadastrada na Meta (Meta Business › Pagamentos), as mensagens comuns param de ser entregues quando as grátis
        acabam. Os números são da Meta e podem levar algumas horas para atualizar.
      </p>
    </section>
  );
}
