'use client';

import { useId, useState } from 'react';
import { Send } from 'lucide-react';
import { useTransition } from '@/components/use-transition';
import { CLINIC_TEMPLATE, previewClinicText, toClinicTemplate, type ClinicPurpose } from '@/lib/clinic-templates';

/** Situação de um texto na Meta, em palavras da clínica. */
export const META_STATUS: Record<string, { label: string; cls: string }> = {
  NONE: { label: 'Ainda não mandado', cls: 'bg-surface-alt text-muted-foreground' },
  PENDING: { label: 'Esperando a Meta aprovar', cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
  APPROVED: { label: 'Aprovado', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' },
  REJECTED: { label: 'Recusado pela Meta', cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300' },
  PAUSED: { label: 'Pausado pela Meta', cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300' },
  DISABLED: { label: 'Desativado pela Meta', cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300' },
};

const MOTIVOS: Record<string, string> = {
  INVALID_FORMAT: 'o formato do texto não foi aceito',
  TAG_CONTENT_MISMATCH: 'o texto não combina com o tipo da mensagem',
  PROMOTIONAL: 'o texto parece propaganda',
  ABUSIVE_CONTENT: 'conteúdo não permitido',
  SCAM: 'a Meta achou o texto suspeito',
};

/** O motivo da recusa, que a Meta manda em código. */
export const rejectionText = (reason: string) => MOTIVOS[reason] ?? reason;

export function MetaStatusBadge({ status }: { status: string }) {
  const s = META_STATUS[status] ?? META_STATUS.NONE;
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

/** Como o paciente lê, com um paciente de exemplo. O *negrito* do WhatsApp aparece como negrito. */
export function TemplatePreview({ purpose, text }: { purpose: ClinicPurpose; text: string }) {
  return (
    <figure className="rounded-lg bg-board p-3">
      <figcaption className="mb-2 text-xs font-medium text-muted-foreground">Como chega no WhatsApp (paciente de exemplo)</figcaption>
      <p className="whitespace-pre-wrap break-words rounded-lg bg-surface px-3 py-2 text-sm shadow-card">
        {previewClinicText(purpose, text)
          .split(/(\*[^*\n]+\*)/g)
          .map((parte, i) => (/^\*[^*\n]+\*$/.test(parte) ? <strong key={i}>{parte.slice(1, -1)}</strong> : <span key={i}>{parte}</span>))}
      </p>
    </figure>
  );
}

/** O texto, a prévia e o botão de mandar para a Meta. Nada é mandado sem o clique. */
export function ClinicTemplateEditor({
  purpose,
  initial,
  onSubmit,
  onDone,
}: {
  purpose: ClinicPurpose;
  initial: string;
  onSubmit: (text: string) => Promise<{ ok: true; submitted: boolean } | { ok: false; message: string }>;
  onDone?: () => void;
}) {
  const id = useId();
  const [texto, setTexto] = useState(initial);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pending, start] = useTransition();
  const rascunho = toClinicTemplate(purpose, texto);

  function mandar() {
    setAviso(null);
    start(async () => {
      const r = await onSubmit(texto);
      if (!r.ok) return setAviso({ ok: false, texto: r.message });
      setAviso({
        ok: true,
        texto: r.submitted
          ? 'Mandado para a Meta. A aprovação costuma sair em minutos, às vezes em até 24 horas.'
          : 'Este texto já foi mandado antes. Para mudar, edite o texto.',
      });
      onDone?.();
    });
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-2">
        <label htmlFor={id} className="block text-sm font-medium">
          Texto da mensagem
        </label>
        <textarea
          id={id}
          rows={6}
          maxLength={900}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          aria-describedby={`${id}-dica`}
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <p id={`${id}-dica`} className="text-xs text-muted-foreground">
          Você pode usar {CLINIC_TEMPLATE[purpose].keys.map((k) => `{${k}}`).join(', ')}.
        </p>
        {texto.trim() && !rascunho.ok && <p className="text-sm text-destructive">{rascunho.message}</p>}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="button" onClick={mandar} disabled={pending || !rascunho.ok} className="btn-primary btn-md">
            <Send className="h-4 w-4" aria-hidden="true" /> {pending ? 'Mandando…' : 'Mandar para a Meta aprovar'}
          </button>
          <p role="status" className={`min-w-0 flex-1 text-sm ${aviso?.ok ? 'text-success' : 'text-destructive'}`}>
            {aviso?.texto}
          </p>
        </div>
      </div>
      <div className="lg:self-start">
        <TemplatePreview purpose={purpose} text={texto || ' '} />
      </div>
    </div>
  );
}
