'use client';

import { useId, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTransition } from '@/components/use-transition';
import { leaveContact } from './actions';

const campo = 'mt-1 block h-11 w-full rounded-lg border border-border bg-surface px-3 text-base font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Nome e WhatsApp de quem recebeu o link. */
export function ContactForm({ token }: { token: string }) {
  const id = useId();
  const [nome, setNome] = useState('');
  const [fone, setFone] = useState('');
  const [aceite, setAceite] = useState(false);
  const [website, setWebsite] = useState('');
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(false);
  const [enviando, start] = useTransition();

  if (feito) {
    return (
      <div role="status" className="mt-6 flex gap-3 rounded-xl border border-border bg-surface p-5">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
        <div>
          <p className="font-semibold">Recebemos o seu contato</p>
          <p className="mt-1 text-sm text-muted-foreground">A clínica vai chamar você pelo WhatsApp.</p>
        </div>
      </div>
    );
  }
  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setErro('');
        start(async () => {
          const r = await leaveContact({ token, name: nome, phone: fone, consent: aceite as true, website }).catch(() => ({ ok: false as const, message: 'Não deu para enviar. Confira a internet e tente de novo.' }));
          if (r.ok) setFeito(true);
          else setErro(r.message);
        });
      }}
    >
      <label htmlFor={`${id}-nome`} className="block text-sm font-medium">
        Seu nome
        <input id={`${id}-nome`} required autoComplete="name" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} className={campo} />
      </label>
      <label htmlFor={`${id}-fone`} className="block text-sm font-medium">
        Seu WhatsApp
        <input id={`${id}-fone`} required maxLength={20} type="tel" autoComplete="tel-national" placeholder="(11) 99999-9999" value={fone} onChange={(e) => setFone(e.target.value)} className={campo} />
      </label>
      <div className="absolute -left-[9999px]" aria-hidden="true">
        <label htmlFor={`${id}-site`}>Site</label>
        <input id={`${id}-site`} tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" required checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-border" />
        <span>
          Concordo que a clínica guarde estes dados e me chame pelo WhatsApp, conforme a{' '}
          <a href="/privacidade" target="_blank" className="font-medium text-primary underline underline-offset-2">
            política de privacidade<span className="sr-only"> (abre em outra aba)</span>
          </a>
          .
        </span>
      </label>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
      <button type="submit" disabled={enviando} className="btn-primary btn-md h-11 w-full">
        {enviando ? 'Enviando…' : 'Quero que a clínica me chame'}
      </button>
    </form>
  );
}
