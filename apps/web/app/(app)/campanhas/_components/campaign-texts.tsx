'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { ClinicTemplateEditor, MetaStatusBadge, rejectionText } from '@/components/clinic-template-editor';
import type { CampaignText } from '@/lib/clinic-templates-sync';
import { submitCampaignText } from '../actions';

const EXEMPLO = 'Oi, {nome}! Neste mês a {clinica} está com horários abertos para avaliação e limpeza. Quer marcar a sua? É só responder esta mensagem.';

/** Os textos de campanha e a situação de cada um na Meta. */
export function CampaignTexts({ texts }: { texts: CampaignText[] }) {
  const router = useRouter();
  const [novo, setNovo] = useState(texts.length === 0);
  return (
    <section aria-labelledby="textos-campanha" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 id="textos-campanha" className="text-sm font-semibold">
          Textos das campanhas
        </h2>
        <button type="button" onClick={() => setNovo((v) => !v)} aria-expanded={novo} className="btn-outline btn-sm">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {novo ? 'Fechar' : 'Novo texto'}
        </button>
      </div>
      {novo && (
        <div className="border-b border-border px-5 py-5">
          <ClinicTemplateEditor purpose="CAMPAIGN" initial={EXEMPLO} onSubmit={submitCampaignText} onDone={() => router.refresh()} />
        </div>
      )}
      {texts.length === 0 ? (
        <p className="px-5 py-5 text-sm text-muted-foreground">Nenhum texto mandado ainda. Escreva o primeiro aqui em cima.</p>
      ) : (
        <ul className="divide-y divide-border">
          {texts.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm">{t.text}</p>
                {t.status === 'REJECTED' && t.rejectedReason && <p className="mt-1 text-xs text-destructive">Motivo da recusa: {rejectionText(t.rejectedReason)}</p>}
              </div>
              <MetaStatusBadge status={t.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
