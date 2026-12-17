'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, Paperclip } from 'lucide-react';
import { finishUploadAction, startUploadAction } from '@/app/(app)/pacientes/[id]/docs-actions';
import { directUpload } from '@/components/direct-upload';
import { ErrorText } from '@/components/fin/ui';
import type { OrderView } from '@/lib/prosthetics-server';
import { orderFiles, type OrderFile } from '../actions';

/** Foto, pedido assinado e escaneamento do trabalho. Ficam também nos arquivos do paciente. */
export function OrderFiles({ order: o }: { order: OrderView }) {
  const [dados, setDados] = useState<{ files: OrderFile[]; canUpload: boolean } | null>(null);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const carregar = useCallback(async () => {
    const r = await orderFiles(o.id).catch(() => null);
    if (r?.ok) setDados(r.data);
    else setErro(r?.message ?? 'Não deu para abrir os anexos. Confira a internet e tente de novo.');
  }, [o.id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const enviar = async (lista: File[]) => {
    setErro('');
    setEnviando(true);
    for (const original of lista) {
      // O Windows chama o ZIP por outro nome; o servidor confere o conteúdo.
      const f = /\.zip$/i.test(original.name) ? new File([original], original.name, { type: 'application/zip' }) : original;
      const r = await directUpload(
        f,
        (m) => startUploadAction(o.patientId, { ...m, prostheticOrderId: o.id }),
        (m) => finishUploadAction(o.patientId, { ...m, prostheticOrderId: o.id }),
      ).catch(() => ({ ok: false as const, message: 'O envio falhou. Confira a internet e tente de novo.' }));
      if (!r.ok) {
        setErro(`${original.name}: ${r.message}`);
        break;
      }
    }
    await carregar();
    setEnviando(false);
  };

  return (
    <section aria-labelledby="anexos-protese">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="anexos-protese" className="text-sm font-semibold">
          Anexos
        </h3>
        {!o.cancelled && dados?.canUpload && (
          <label className={`btn-outline btn-sm relative cursor-pointer focus-within:outline-2 focus-within:outline-ring ${enviando ? 'pointer-events-none opacity-60' : ''}`}>
            <Paperclip className="h-4 w-4" aria-hidden="true" /> {enviando ? 'Enviando...' : 'Anexar'}
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf,.zip"
              disabled={enviando}
              className="sr-only"
              onChange={(e) => {
                // A lista se esvazia junto com o campo: copia antes.
                const lista = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (lista.length) void enviar(lista);
              }}
            />
          </label>
        )}
      </div>
      {dados && dados.files.length > 0 ? (
        <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {dados.files.map((f) => (
            <li key={f.id}>
              <a href={f.url ?? undefined} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border text-xs hover:border-primary focus-visible:outline-2 focus-visible:outline-ring">
                {f.image && f.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt="" className="h-20 w-full object-cover" />
                ) : (
                  <span className="flex h-20 items-center justify-center bg-surface-alt text-muted-foreground">
                    <FileText className="h-6 w-6" aria-hidden="true" />
                  </span>
                )}
                <span className="block truncate px-2 py-1">{f.name}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        !erro && <p className="mt-1 text-sm text-muted-foreground">{dados ? 'Foto, pedido assinado em PDF ou o escaneamento compactado em ZIP, com até 10 MB cada.' : 'Abrindo...'}</p>
      )}
      <ErrorText>{erro}</ErrorText>
    </section>
  );
}
