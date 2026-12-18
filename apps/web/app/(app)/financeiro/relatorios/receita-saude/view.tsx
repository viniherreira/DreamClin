'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Download, ExternalLink, Info, TriangleAlert } from 'lucide-react';
import { ErrorText, Field, inputCls } from '@/components/fin/ui';
import { useTransition } from '@/components/use-transition';
import { dayBR, type Day } from '@/lib/financeiro/dates';
import { filePartCount, HEALTH_OCCUPATIONS, lastIssueDay, LEFT_REASON_LABEL, MAX_REGISTRY, RECEITA_SAUDE_MANUAL, type LeftOut } from '@/lib/financeiro/health-receipt';
import { formatCents } from '@/lib/financeiro/money';
import { instantDateTimeBR } from '@/lib/tz';
import { saveHealthProfile } from './actions';

interface Professional {
  id: string;
  name: string;
  /** Os dois últimos números, para conferir sem mostrar o CPF inteiro. */
  cpfEnd: string | null;
  occupation: string | null;
  suggested: string | null;
  registry: string | null;
}

interface Props {
  today: Day;
  month: string;
  clinicHasCnpj: boolean;
  canEdit: boolean;
  professionals: { id: string; name: string }[];
  professional: Professional | null;
  lines: { key: string; paidOn: Day; cents: number; patient: string; payer: string | null; description: string }[];
  left: LeftOut[];
  exported: { at: string; by: string | null } | null;
}

const th = 'px-3 py-2.5';
const ROTA = '/financeiro/relatorios/receita-saude';

function Aviso({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: React.ReactNode }) {
  const Icone = tone === 'warn' ? TriangleAlert : Info;
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm ${tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100' : 'border-border bg-surface'}`}>
      <Icone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function HealthReceiptView(p: Props) {
  const router = useRouter();
  const { professional: prof, lines, left, month } = p;
  const total = lines.reduce((s, l) => s + l.cents, 0);
  const pronto = Boolean(prof?.cpfEnd && prof.occupation);
  const partes = filePartCount(lines.length);
  const prazo = lastIssueDay(Number(month.slice(0, 4)));
  const ir = (q: { profissional?: string; mes?: string }) => {
    const u = new URLSearchParams({ profissional: prof?.id ?? '', mes: month, ...q });
    router.push(`${ROTA}?${u}`);
  };
  const arquivo = (parte: number) => `${ROTA}/arquivo?${new URLSearchParams({ profissional: prof?.id ?? '', mes: month, parte: String(parte) })}`;

  return (
    <div className="space-y-5">
      <Aviso tone={p.clinicHasCnpj ? 'warn' : 'info'}>
        {p.clinicHasCnpj ? 'Esta clínica tem CNPJ no cadastro. ' : ''}
        Clínica com CNPJ emite nota fiscal e não usa este caminho. O Receita Saúde é só para o profissional que recebe no próprio CPF.
      </Aviso>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Profissional" className="w-full sm:w-72">
          {(id) => (
            <select id={id} value={prof?.id ?? ''} onChange={(e) => ir({ profissional: e.target.value })} className={inputCls}>
              {p.professionals.length === 0 && <option value="">Nenhum profissional</option>}
              {p.professionals.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Mês do recebimento" className="w-full sm:w-48">
          {(id) => <input id={id} type="month" max={p.today.slice(0, 7)} value={month} onChange={(e) => e.target.value && ir({ mes: e.target.value })} className={inputCls} />}
        </Field>
      </div>

      {prof && <ProfileForm key={prof.id} prof={prof} canEdit={p.canEdit} />}

      {prof && (
        <section aria-labelledby="rs-entra" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="rs-entra" className="text-base font-semibold">
                Entra no arquivo
              </h2>
              <p className="text-sm text-muted-foreground">
                {lines.length === 1 ? '1 recibo' : `${lines.length} recibos`}, total de <span className="tabular-nums">{formatCents(total)}</span>
              </p>
            </div>
            {pronto && lines.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: partes }, (_, i) => (
                  <a key={i} href={arquivo(i + 1)} download className="btn-primary btn-md" onClick={() => setTimeout(() => router.refresh(), 2500)}>
                    <Download className="h-4 w-4" aria-hidden="true" /> {partes > 1 ? `Baixar parte ${i + 1}` : 'Baixar o arquivo'}
                  </a>
                ))}
              </div>
            )}
          </div>
          {!pronto && lines.length > 0 && <Aviso>Preencha o CPF e a ocupação do profissional para baixar o arquivo.</Aviso>}
          {p.exported && (
            <Aviso tone="warn">
              Este mês já foi baixado em {instantDateTimeBR(p.exported.at)}
              {p.exported.by ? ` por ${p.exported.by}` : ''}. Se ele já foi importado no Carnê-Leão, não importe de novo: os recibos sairiam repetidos.
            </Aviso>
          )}
          {p.today > prazo && <Aviso tone="warn">O prazo da Receita para emitir recibos de {month.slice(0, 4)} terminou em {dayBR(prazo)}.</Aviso>}
          {lines.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-surface p-6 text-center text-sm text-muted-foreground">Nenhum recebimento deste mês entra no arquivo.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-card">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Recebimentos que entram no arquivo</caption>
                <thead className="bg-surface-alt/60 text-left text-xs font-semibold text-muted-foreground">
                  <tr>
                    <th scope="col" className={th}>Data</th>
                    <th scope="col" className={th}>Paciente</th>
                    <th scope="col" className={th}>Quem pagou</th>
                    <th scope="col" className={th}>Descrição no recibo</th>
                    <th scope="col" className={`${th} text-right`}>Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {lines.map((l) => (
                    <tr key={l.key}>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{dayBR(l.paidOn)}</td>
                      <td className="px-3 py-2">{l.patient}</td>
                      <td className="px-3 py-2">{l.payer ?? <span className="text-muted-foreground">O paciente</span>}</td>
                      <td className="px-3 py-2 text-muted-foreground">{l.description}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCents(l.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {left.length > 0 && (
        <section aria-labelledby="rs-fora" className="space-y-3">
          <div>
            <h2 id="rs-fora" className="text-base font-semibold">
              Ficou de fora
            </h2>
            <p className="text-sm text-muted-foreground">Corrija o cadastro e volte aqui para o recebimento entrar.</p>
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border bg-surface shadow-card">
            {left.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm">
                <span className="tabular-nums text-muted-foreground">{dayBR(l.paidOn)}</span>
                <span className="min-w-0 flex-1">
                  {l.patientId ? (
                    <Link href={`/pacientes/${l.patientId}`} className="font-medium hover:underline">
                      {l.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{l.name || `Recebimento nº ${l.code}`}</span>
                  )}
                  <span className="block text-xs text-muted-foreground">{LEFT_REASON_LABEL[l.reason]}</span>
                </span>
                <span className="tabular-nums">{formatCents(l.cents)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="rs-como" className="rounded-xl border border-border bg-surface p-4 text-sm shadow-card">
        <h2 id="rs-como" className="font-semibold">
          Como importar na Receita
        </h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Entre no Portal e-CAC com a conta gov.br do profissional e abra o Carnê-Leão.</li>
          <li>No menu Escrituração, escolha Importar Escrituração e selecione o arquivo.</li>
          <li>Clique em Analisar Arquivo e confira o resultado.</li>
          <li>Sem erros, clique em Importar. A Receita emite um recibo para cada linha.</li>
        </ol>
        <p className="mt-3 text-muted-foreground">Recibo emitido com erro pode ser cancelado em até dez dias. Em dúvida sobre o imposto, fale com o contador.</p>
        <a href={RECEITA_SAUDE_MANUAL} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 font-medium text-primary hover:underline">
          Manual do Receita Saúde <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">(abre em outra aba)</span>
        </a>
      </section>
    </div>
  );
}

function ProfileForm({ prof, canEdit }: { prof: Professional; canEdit: boolean }) {
  const completo = Boolean(prof.cpfEnd && prof.occupation);
  const [aberto, setAberto] = useState(!completo);
  const [cpf, setCpf] = useState('');
  const [ocupacao, setOcupacao] = useState(prof.occupation ?? prof.suggested ?? '');
  const [registro, setRegistro] = useState(prof.registry ?? '');
  const [erro, setErro] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();

  if (!aberto || !canEdit) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <p>{completo ? `CPF terminado em ${prof.cpfEnd}, ${HEALTH_OCCUPATIONS.find((o) => o.code === prof.occupation)?.label ?? ''}${prof.registry ? `, registro ${prof.registry}` : ''}.` : 'Falta o CPF ou a ocupação deste profissional. Peça ao dono ou administrador para preencher.'}</p>
        {canEdit && (
          <button type="button" onClick={() => setAberto(true)} className="btn-ghost btn-sm">
            Mudar
          </button>
        )}
      </div>
    );
  }

  return (
    <form
      className="rounded-xl border border-border bg-surface p-4 shadow-card"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setErro('');
          const r = await saveHealthProfile({ professionalId: prof.id, cpf, occupation: ocupacao, registry: registro });
          if (!r.ok) return setErro(r.message);
          setCpf('');
          setAberto(false);
          router.refresh();
        });
      }}
    >
      <h2 className="text-sm font-semibold">Dados de {prof.name} no Carnê-Leão</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="CPF do profissional" hint={prof.cpfEnd ? `Já guardado, terminado em ${prof.cpfEnd}. Em branco, continua o mesmo.` : 'O mesmo da conta gov.br usada no Carnê-Leão.'}>
          {(id) => <input id={id} inputMode="numeric" autoComplete="off" maxLength={14} value={cpf} onChange={(e) => setCpf(e.target.value)} className={inputCls} />}
        </Field>
        <Field label="Ocupação" hint="A Receita só aceita estas seis.">
          {(id) => (
            <select id={id} value={ocupacao} onChange={(e) => setOcupacao(e.target.value)} className={inputCls}>
              <option value="">Escolha</option>
              {HEALTH_OCCUPATIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Registro profissional (opcional)" hint="Só para quem tem mais de um registro ativo. Escreva como aparece no Carnê-Leão.">
          {(id) => <input id={id} maxLength={MAX_REGISTRY} value={registro} onChange={(e) => setRegistro(e.target.value)} className={inputCls} />}
        </Field>
      </div>
      <ErrorText>{erro}</ErrorText>
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary btn-sm">
          {pending ? 'Salvando…' : 'Salvar'}
        </button>
        {completo && (
          <button type="button" onClick={() => setAberto(false)} className="btn-ghost btn-sm">
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
