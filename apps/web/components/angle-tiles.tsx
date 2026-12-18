'use client';

import { useRef, useState } from 'react';
import { Camera, Check, ImagePlus } from 'lucide-react';
import { AngleGuide, GuidedCamera, photoToJpeg } from '@/components/guided-camera';
import { ANGLE_KEYS, ANGLES, angleKey, angleName, cleanAngleLabel, type Angle } from '@/lib/before-after';

/**
 * Os ângulos, cada um com a câmera guiada e a escolha de uma foto pronta. A
 * mesma peça na ficha do paciente e no celular (QR code).
 */
export function AngleTiles({
  onFile,
  previous,
  disabled,
}: {
  /** Sobe a foto; devolve a mensagem de erro, ou nulo quando deu certo. */
  onFile: (angle: Angle, label: string | null, file: File) => Promise<string | null>;
  /** A última foto de cada ângulo, para a transparência da câmera. */
  previous?: ReadonlyMap<string, string | null>;
  disabled?: boolean;
}) {
  const [camera, setCamera] = useState<Angle | null>(null);
  const [escolher, setEscolher] = useState<Angle | null>(null);
  const [livre, setLivre] = useState('');
  const [enviando, setEnviando] = useState<Angle | null>(null);
  const [feitas, setFeitas] = useState<Partial<Record<Angle, number>>>({});
  const [erro, setErro] = useState('');
  const arquivo = useRef<HTMLInputElement>(null);
  const nomeLivre = cleanAngleLabel(livre);

  const envia = async (angle: Angle, file: File) => {
    setCamera(null);
    setErro('');
    setEnviando(angle);
    const jpg = file.type === 'image/jpeg' && file.name === `${angle.toLowerCase()}.jpg` ? file : await photoToJpeg(file);
    const e = jpg ? await onFile(angle, angle === 'LIVRE' ? nomeLivre : null, jpg) : 'Este aparelho não abre esse formato de foto. Use JPG ou PNG.';
    setEnviando(null);
    if (e) setErro(e);
    else setFeitas((f) => ({ ...f, [angle]: (f[angle] ?? 0) + 1 }));
  };

  return (
    <div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {ANGLE_KEYS.map((k) => {
          const parado = disabled || enviando !== null || (k === 'LIVRE' && !nomeLivre);
          return (
            <li key={k} className="flex flex-col rounded-xl border border-border bg-surface p-2.5">
              <div className="flex items-center justify-between gap-1 text-xs font-medium">
                {ANGLES[k].label}
                {feitas[k] ? (
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" /> {feitas[k]}
                    <span className="sr-only"> enviadas</span>
                  </span>
                ) : null}
              </div>
              <AngleGuide angle={k} className="mx-auto my-2 h-20 text-muted-foreground" />
              {k === 'LIVRE' && <input value={livre} onChange={(e) => setLivre(e.target.value)} maxLength={60} aria-label="Nome da área" placeholder="Ex.: abdômen de frente" className="mb-2 h-8 w-full rounded-md border border-border bg-background px-2 text-xs focus-visible:outline-2 focus-visible:outline-ring" />}
              <div className="mt-auto flex gap-1.5">
                <button type="button" disabled={parado} onClick={() => setCamera(k)} className="btn-primary btn-sm flex-1 justify-center">
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" /> {enviando === k ? 'Enviando…' : 'Foto'}
                </button>
                <button
                  type="button"
                  disabled={parado}
                  onClick={() => {
                    setEscolher(k);
                    arquivo.current?.click();
                  }}
                  aria-label={`Escolher uma foto pronta: ${ANGLES[k].label}`}
                  title="Escolher uma foto pronta"
                  className="btn-outline btn-sm"
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <input
        ref={arquivo}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f && escolher) void envia(escolher, f);
        }}
      />
      {erro && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      {camera && <GuidedCamera angle={camera} title={angleName(camera, nomeLivre)} previousUrl={previous?.get(angleKey(camera, nomeLivre))} onPhoto={(f) => void envia(camera, f)} onClose={() => setCamera(null)} />}
    </div>
  );
}
