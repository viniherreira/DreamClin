'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { SwitchCamera, X } from 'lucide-react';
import { ANGLES, type Angle } from '@/lib/before-after';
import { figureOf } from '@/lib/aesthetic-figures';

/** A foto sai sempre em pé, 4 por 5: duas fotos do mesmo ângulo encaixam. */
const RAZAO = 4 / 5;
const ALTURA_MAX = 2000;

const paraJpeg = (canvas: HTMLCanvasElement, name: string): Promise<File> =>
  new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(new File([b], name, { type: 'image/jpeg' })) : falha(new Error('jpeg'))), 'image/jpeg', 0.9));

/**
 * Foto escolhida da galeria vira JPG no próprio aparelho. Acerta a rotação,
 * aceita os formatos que o navegador abre e tira o local e os dados do celular
 * que vêm escondidos no arquivo.
 */
export async function photoToJpeg(file: File): Promise<File | null> {
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const escala = Math.min(1, ALTURA_MAX / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * escala);
    c.height = Math.round(img.height * escala);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    return await paraJpeg(c, `${file.name.replace(/\.\w+$/, '') || 'foto'}.jpg`);
  } catch {
    return null;
  }
}

/** O desenho por cima da câmera: contorno do rosto, linha dos olhos e do queixo. */
export function AngleGuide({ angle, className = '' }: { angle: Angle; className?: string }) {
  const view = ANGLES[angle].figure;
  const traco = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round' as const, vectorEffect: 'non-scaling-stroke' as const };
  if (view) {
    const f = figureOf(view);
    return (
      <svg viewBox={`0 0 ${f.width} ${f.height}`} className={className} aria-hidden="true">
        {f.paths.map((p, i) => (
          <path key={i} d={p.d} {...traco} strokeWidth={p.kind === 'shape' ? 1.8 : 1} opacity={p.kind === 'shape' ? 1 : 0.7} />
        ))}
      </svg>
    );
  }
  if (angle === 'LIVRE') {
    return (
      <svg viewBox="0 0 400 500" className={className} aria-hidden="true">
        <path d="M60 110 V60 H110 M290 60 H340 V110 M340 390 V440 H290 M110 440 H60 V390 M200 225 V275 M175 250 H225" {...traco} strokeWidth={2} />
      </svg>
    );
  }
  // 45°: o rosto vira e a linha do meio sai do centro.
  const d = angle === 'DIR_45' ? 1 : -1;
  return (
    <svg viewBox="0 0 400 520" className={className} aria-hidden="true">
      <g transform={d === 1 ? undefined : 'translate(400 0) scale(-1 1)'}>
        <path d="M188 46 C104 46 74 116 80 204 C84 268 112 316 158 366 C190 400 230 414 258 400 C288 384 300 346 304 306 C308 284 320 262 318 236 C316 222 306 214 306 198 C308 104 276 46 188 46 Z" {...traco} strokeWidth={1.8} />
        <path d="M256 60 C286 130 292 220 262 396" {...traco} strokeWidth={1} strokeDasharray="5 5" opacity={0.7} />
        <path d="M170 208 C186 196 212 196 226 210 M274 206 C284 198 296 198 304 206 M256 212 C268 240 286 262 284 278 C280 290 266 292 256 290 M212 342 C236 332 262 332 284 340" {...traco} strokeWidth={1} opacity={0.7} />
        <path d="M104 210 C88 198 78 216 86 244 C92 266 102 280 112 276" {...traco} strokeWidth={1} opacity={0.7} />
      </g>
    </svg>
  );
}

/**
 * Câmera com guia de enquadramento. Mostra o contorno do ângulo e, quando há, a
 * foto anterior bem clara por baixo, para repetir a mesma posição. Sem acesso à
 * câmera, oferece a câmera do próprio aparelho.
 */
export function GuidedCamera({
  angle,
  title,
  previousUrl,
  onPhoto,
  onClose,
}: {
  angle: Angle;
  title: string;
  previousUrl?: string | null;
  onPhoto: (file: File) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const [lado, setLado] = useState<'environment' | 'user'>('environment');
  const [estado, setEstado] = useState<'abrindo' | 'pronta' | 'sem'>('abrindo');
  const [anterior, setAnterior] = useState(true);
  const [guia, setGuia] = useState(true);
  const [foto, setFoto] = useState<{ file: File; url: string } | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let vivo = true;
    let fluxo: MediaStream | null = null;
    setEstado('abrindo');
    void (async () => {
      try {
        fluxo = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: lado }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
        if (!vivo) {
          fluxo.getTracks().forEach((t) => t.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = fluxo;
          await video.current.play().catch(() => undefined);
        }
        setEstado('pronta');
      } catch {
        if (vivo) setEstado('sem');
      }
    })();
    return () => {
      vivo = false;
      fluxo?.getTracks().forEach((t) => t.stop());
    };
  }, [lado]);

  const url = foto?.url;
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  const mostra = (file: File) => setFoto({ file, url: URL.createObjectURL(file) });

  const tira = useCallback(async () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    // Corta no centro, igual ao que aparece na tela.
    const w = Math.min(v.videoWidth, v.videoHeight * RAZAO);
    const h = w / RAZAO;
    const escala = Math.min(1, ALTURA_MAX / h);
    const c = document.createElement('canvas');
    c.width = Math.round(w * escala);
    c.height = Math.round(h * escala);
    c.getContext('2d')!.drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, c.width, c.height);
    mostra(await paraJpeg(c, `${angle.toLowerCase()}.jpg`));
  }, [angle]);

  const escolhe = async (f: File | undefined) => {
    if (!f) return;
    const jpg = await photoToJpeg(f);
    if (jpg) mostra(jpg);
    else setErro('Este aparelho não abre esse formato de foto. Use JPG ou PNG.');
  };

  return (
    <Dialog.Root open onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-neutral-950" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col text-white focus:outline-none">
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-base font-semibold text-white">{title}</Dialog.Title>
              <p className="text-xs text-white/70">{ANGLES[angle].tip}</p>
            </div>
            <Dialog.Close aria-label="Fechar câmera" className="ml-auto rounded-lg p-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
              <X className="h-5 w-5" aria-hidden="true" />
            </Dialog.Close>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center px-2">
            <div className="relative aspect-[4/5] max-h-full w-full max-w-[min(100%,calc((100dvh-190px)*0.8))] overflow-hidden rounded-xl bg-black">
              {foto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={foto.url} alt="Foto que você acabou de tirar" className="h-full w-full object-cover" />
              ) : (
                <>
                  <video ref={video} playsInline muted className="h-full w-full object-cover" />
                  {previousUrl && anterior && estado === 'pronta' && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previousUrl} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35" />
                  )}
                  {guia && estado === 'pronta' && <AngleGuide angle={angle} className="pointer-events-none absolute inset-0 h-full w-full text-white/80" />}
                  {estado === 'abrindo' && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70">Abrindo a câmera…</p>}
                  {estado === 'sem' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm">
                      <p>Não consegui abrir a câmera aqui. Libere a câmera no navegador ou use a câmera do aparelho.</p>
                      <button type="button" onClick={() => arquivo.current?.click()} className="btn-primary btn-md">
                        Usar a câmera do aparelho
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <input ref={arquivo} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void escolhe(e.target.files?.[0])} />
          {erro && (
            <p role="alert" className="px-4 pt-2 text-center text-sm text-red-300">
              {erro}
            </p>
          )}
          <div className="flex min-h-24 flex-wrap items-center justify-center gap-3 px-4 py-3">
            {foto ? (
              <>
                <button type="button" onClick={() => setFoto(null)} className="rounded-lg border border-white/40 px-4 py-2 text-sm font-medium hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                  Tirar outra
                </button>
                <button type="button" onClick={() => onPhoto(foto.file)} className="btn-primary btn-md">
                  Usar esta foto
                </button>
              </>
            ) : (
              estado === 'pronta' && (
                <>
                  <span className="flex flex-col gap-1 text-xs">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={guia} onChange={(e) => setGuia(e.target.checked)} className="h-4 w-4" /> Guia
                    </label>
                    {previousUrl && (
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={anterior} onChange={(e) => setAnterior(e.target.checked)} className="h-4 w-4" /> Foto anterior
                      </label>
                    )}
                  </span>
                  <button type="button" onClick={() => void tira()} aria-label="Tirar foto" className="h-16 w-16 rounded-full border-4 border-white bg-white/30 transition-transform hover:bg-white/50 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" />
                  <button type="button" onClick={() => setLado(lado === 'user' ? 'environment' : 'user')} aria-label="Trocar de câmera" className="rounded-lg p-3 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                    <SwitchCamera className="h-6 w-6" aria-hidden="true" />
                  </button>
                </>
              )
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
