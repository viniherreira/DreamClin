'use client';

import { useEffect, useState } from 'react';
import { ErrorText, Modal } from '@/components/fin/ui';
import { ShareLink } from '@/components/share-link';
import { patientReferralLink } from '../actions';

/** O link do paciente, para ele mandar a quem quiser indicar. */
export function ReferralLinkDialog({ patientId, phone, onClose }: { patientId: string; phone: string | null; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    patientReferralLink(patientId)
      .then((r) => {
        if (!vivo) return;
        if (r.ok) setUrl(r.data.url);
        else setErro(r.message);
      })
      .catch(() => {
        if (vivo) setErro('Não deu para criar o link. Confira a internet e tente de novo.');
      });
    return () => {
      vivo = false;
    };
  }, [patientId]);
  return (
    <Modal open onOpenChange={(x) => !x && onClose()} title="Link de indicação" description="Mande ao paciente. Quem entrar por este link chega à clínica com a indicação dele já preenchida.">
      <ErrorText>{erro}</ErrorText>
      {!url && !erro && <p className="text-sm text-muted-foreground">Criando o link…</p>}
      {url && <ShareLink url={url} phone={phone ?? undefined} text="Este é o seu link para indicar a nossa clínica. Pode mandar para quem quiser:" />}
    </Modal>
  );
}
