'use client';

import { useId, useState } from 'react';
import { useTransition } from '@/components/use-transition';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, BadgeCheck, Megaphone, Unplug } from 'lucide-react';
import {
  chooseAdAccountsAction,
  disconnectAdsAction,
  finishAdsLoginAction,
  listAdAccountsAction,
} from '@/app/(crm)/crm/whatsapp/ads-actions';
import { loadMetaSdk } from './whatsapp-official-connect';
import { isNonBrl, MAX_AD_ACCOUNTS, mixedCurrencies, namesList, NON_BRL_MESSAGE } from '@/crm/ads-rules';

/**
 * Conectar o Gerenciador de Anúncios da Meta: um botão que abre a janela da
 * Meta. O token nunca passa pela tela; aqui só chegam o nome e o número das
 * contas, para a pessoa marcar quais acompanhar (uma ou várias).
 */

export interface AdsLoginConfig {
  appId: string;
  configId: string;
  version: string;
  /** 'token': a janela devolve o token de pessoa; 'code': devolve o código (token de sistema). */
  flow: 'token' | 'code';
}

export interface AdsConnectionView {
  state: 'none' | 'choosing' | 'connected';
  /** As contas ligadas (vazio enquanto a pessoa escolhe). */
  accounts: { id: string; name: string | null; currency: string | null }[];
  connectedAt: string | null;
}

interface Account {
  id: string;
  name: string;
  currency: string | null;
  spentCents: number;
}

const dinheiro = (cents: number, currency: string | null) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: currency ?? 'BRL', maximumFractionDigits: 0 }).format(cents / 100);

export function AdsConnect({
  connection,
  login,
  metaEvents,
  canManage = true,
}: {
  connection: AdsConnectionView;
  /** Nulo: o servidor ainda não tem a configuração da Meta para anúncios. */
  login: AdsLoginConfig | null;
  /** A chave "Avisar a Meta quando agendar ou fechar" está ligada? */
  metaEvents: boolean;
  canManage?: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [pending, start] = useTransition();
  const [estado, setEstado] = useState<'parado' | 'aberto' | 'salvando'>('parado');
  const [contas, setContas] = useState<Account[] | null>(null);
  const [escolhidas, setEscolhidas] = useState<string[]>([]);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const ocupado = pending || estado !== 'parado';

  async function abrir() {
    if (!login) return;
    setErro('');
    setAviso('');
    try {
      await loadMetaSdk(login.appId, login.version);
    } catch {
      setErro('Não foi possível abrir a janela da Meta. Confira se algum bloqueador de anúncios está ativo nesta página.');
      return;
    }
    setEstado('aberto');
    window.FB!.login(
      (r) => {
        const code = r.authResponse?.code;
        const accessToken = r.authResponse?.accessToken;
        if (!code && !accessToken) return setEstado('parado');
        setEstado('salvando');
        // O token só passa daqui para o servidor, que confere com a Meta e guarda cifrado; nunca aparece na tela.
        void finishAdsLoginAction(code ? { code } : { accessToken }, `${window.location.origin}${window.location.pathname}`).then((res) => {
          setEstado('parado');
          if (!res.ok) return setErro(res.message);
          if (res.chosen.length) {
            setContas(null);
            setAviso(`Conectado. Acompanhando ${namesList(res.chosen.map((c) => c.name))}.`);
          } else {
            setContas(res.accounts);
            setEscolhidas([]);
          }
          router.refresh();
        }).catch(() => {
          // Rede caiu no meio: o botão não fica preso em "Conectando…".
          setEstado('parado');
          setErro('Não foi possível concluir a conexão. Confira a internet e tente de novo.');
        });
      },
      login.flow === 'code'
        ? { config_id: login.configId, response_type: 'code', override_default_response_type: true }
        : { config_id: login.configId },
    );
  }

  const escolher = () =>
    start(async () => {
      setErro('');
      const r = await chooseAdAccountsAction(escolhidas);
      if (!r.ok) return setErro(r.message);
      const nomes = (contas ?? []).filter((c) => escolhidas.includes(c.id)).map((c) => c.name);
      setContas(null);
      setAviso(nomes.length ? `Acompanhando ${namesList(nomes)}.` : 'Contas de anúncios escolhidas.');
      router.refresh();
    });

  const marcar = (contaId: string) =>
    setEscolhidas((atual) => (atual.includes(contaId) ? atual.filter((x) => x !== contaId) : atual.length >= MAX_AD_ACCOUNTS ? atual : [...atual, contaId]));

  const trocar = () =>
    start(async () => {
      setErro('');
      setAviso('');
      const r = await listAdAccountsAction();
      if (!r.ok) return setErro(r.message);
      setContas(r.accounts);
      setEscolhidas(connection.accounts.map((a) => a.id));
    });

  const desconectar = () => {
    if (!window.confirm('Desconectar o Gerenciador de Anúncios? A tela Anúncios para de mostrar os números da Meta. Nada do CRM é apagado.')) return;
    start(async () => {
      setErro('');
      const r = await disconnectAdsAction();
      if (!r.ok) return setErro(r.message);
      setContas(null);
      setAviso('Gerenciador de Anúncios desconectado.');
      router.refresh();
    });
  };

  // A lista aparece logo depois de conectar com várias contas, ou ao pedir para trocar.
  const lista = contas ?? null;
  const precisaEscolher = connection.state === 'choosing' && !lista;
  const marcadas = (lista ?? []).filter((c) => escolhidas.includes(c.id));
  const moedasMisturadas = mixedCurrencies(marcadas);
  // O CRM guarda valores em real: conta em outra moeda daria um retorno errado.
  const foraDoReal = marcadas.some(isNonBrl);
  const ligadas = connection.accounts;

  return (
    <section aria-labelledby={`${id}-t`} className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
            connection.state === 'connected' ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200' : 'bg-primary/10 text-primary'
          }`}
          aria-hidden="true"
        >
          {connection.state === 'connected' ? <BadgeCheck className="h-5 w-5" /> : <Megaphone className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-t`} className="text-sm font-semibold">
            Gerenciador de Anúncios
          </h2>
          <p className="text-sm text-muted-foreground">
            {connection.state !== 'connected'
              ? 'Facebook e Instagram'
              : ligadas.length === 1
                ? `${ligadas[0].name ?? 'Conta de anúncios'} · conta ${ligadas[0].id}`
                : `${ligadas.length} contas: ${namesList(ligadas.map((a) => a.name ?? `conta ${a.id}`))}`}
          </p>
        </div>
        {connection.state === 'connected' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800 dark:bg-green-900/50 dark:text-green-200">
            Conectado
          </span>
        )}
      </div>

      {connection.state !== 'connected' && (
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          Veja quanto cada anúncio custou e quantos pacientes trouxe. Só leitura: o DreamClin não cria nem altera anúncios.
        </p>
      )}

      {connection.state === 'connected' && !lista && (
        <dl className="mt-4 divide-y divide-border/70 border-t border-border/70 text-sm">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Avisar a Meta quando agendar ou fechar</dt>
            <dd className="text-right">
              {metaEvents ? 'Ligado' : 'Desligado'}{' '}
              <Link href="/crm/configuracoes" className="font-medium text-link underline-offset-2 hover:underline">
                Mudar
              </Link>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Números e gráficos</dt>
            <dd>
              <Link href="/crm/anuncios" className="inline-flex items-center gap-1 font-medium text-link underline-offset-2 hover:underline">
                Abrir a tela Anúncios <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </dd>
          </div>
        </dl>
      )}

      {precisaEscolher && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Falta escolher quais contas de anúncios acompanhar.</span>
        </p>
      )}

      {lista && (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Quais contas de anúncios acompanhar?</legend>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Marque uma ou mais. Na tela Anúncios, os números aparecem somados, com um filtro para ver cada conta.
          </p>
          {lista.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Nenhuma conta de anúncios liberada. Conecte de novo e marque a conta na janela da Meta.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {lista.map((c) => (
                <label
                  key={c.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors ${
                    escolhidas.includes(c.id) ? 'border-primary/60 bg-primary/5' : 'border-border hover:border-border-strong'
                  }`}
                >
                  <input
                    type="checkbox"
                    name={`${id}-conta`}
                    value={c.id}
                    checked={escolhidas.includes(c.id)}
                    onChange={() => marcar(c.id)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      Conta {c.id}
                      {c.currency ? ` · ${c.currency}` : ''}
                    </span>
                  </span>
                  <span className="text-right text-xs text-muted-foreground">
                    <span className="block text-sm font-medium tabular-nums text-foreground">{dinheiro(c.spentCents, c.currency)}</span>
                    já investidos
                  </span>
                </label>
              ))}
            </div>
          )}
          {foraDoReal ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {NON_BRL_MESSAGE}
            </p>
          ) : (
            moedasMisturadas && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                As contas marcadas usam moedas diferentes. Marque contas na mesma moeda, porque os números são somados.
              </p>
            )
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={ocupado || marcadas.length === 0 || moedasMisturadas || foraDoReal} onClick={escolher} className="btn-primary btn-md">
              {pending ? 'Salvando…' : marcadas.length > 1 ? `Acompanhar ${marcadas.length} contas` : 'Acompanhar esta conta'}
            </button>
            {connection.state === 'connected' && (
              <button type="button" disabled={ocupado} onClick={() => setContas(null)} className="btn-ghost btn-md">
                Cancelar
              </button>
            )}
          </div>
        </fieldset>
      )}

      {canManage && !lista && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {connection.state === 'none' &&
            (login ? (
              <button type="button" onClick={() => void abrir()} disabled={ocupado} className="btn-primary btn-md">
                {estado === 'salvando' ? 'Conectando…' : estado === 'aberto' ? 'Continue na janela da Meta…' : 'Conectar Gerenciador de Anúncios'}
              </button>
            ) : (
              <p className="rounded-lg bg-surface-alt px-3 py-2 text-sm">A conexão com o Gerenciador de Anúncios ainda está sendo liberada. Volte em breve.</p>
            ))}
          {connection.state === 'choosing' && (
            <button type="button" onClick={trocar} disabled={ocupado} className="btn-primary btn-md">
              Escolher as contas
            </button>
          )}
          {connection.state === 'connected' && (
            <button type="button" onClick={trocar} disabled={ocupado} className="btn-outline btn-sm">
              Escolher contas
            </button>
          )}
          {connection.state !== 'none' && (
            <button type="button" onClick={desconectar} disabled={ocupado} className="btn-ghost btn-sm">
              <Unplug className="h-3.5 w-3.5" aria-hidden="true" /> Desconectar
            </button>
          )}
          {connection.state !== 'none' && login && (
            <button type="button" onClick={() => void abrir()} disabled={ocupado} className="btn-ghost btn-sm">
              Conectar de novo
            </button>
          )}
        </div>
      )}

      {!canManage && connection.state !== 'connected' && (
        <p className="mt-3 text-sm text-muted-foreground">Só um gestor do CRM pode conectar o Gerenciador de Anúncios.</p>
      )}

      {erro && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {erro}
        </p>
      )}
      <p role="status" aria-live="polite" className={aviso ? 'mt-3 text-sm text-muted-foreground' : 'sr-only'}>
        {aviso}
      </p>
    </section>
  );
}
