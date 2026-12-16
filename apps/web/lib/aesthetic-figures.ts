import type { MapView } from './aesthetic';

/**
 * Os desenhos do mapa de aplicação, feitos por nós e simples de propósito: só o
 * contorno e as referências para marcar o ponto. A tela e o PDF desenham os
 * mesmos traços. Só comandos absolutos (M, L, C, Q, Z), para poder espelhar.
 */
export interface FigurePath {
  d: string;
  /** Contorno (traço forte, com preenchimento) ou detalhe (traço fino). */
  kind: 'shape' | 'line';
}
export interface Figure {
  width: number;
  height: number;
  paths: FigurePath[];
}

/** Espelha um traço na largura do desenho. */
export function mirrorPath(d: string, width: number): string {
  let x = true;
  return d.replace(/-?\d+(?:\.\d+)?/g, (n) => {
    const v = x ? String(Math.round((width - Number(n)) * 100) / 100) : n;
    x = !x;
    return v;
  });
}

const FW = 400;
const FH = 520;
const par = (d: string, width: number): FigurePath[] => [
  { d, kind: 'line' },
  { d: mirrorPath(d, width), kind: 'line' },
];

const FACE_FRONT: Figure = {
  width: FW,
  height: FH,
  paths: [
    { d: 'M152 388 C154 430 150 452 128 466 C104 480 76 486 58 504 L342 504 C324 486 296 480 272 466 C250 452 246 430 248 388 Z', kind: 'shape' },
    { d: 'M86 214 C68 200 60 218 66 244 C71 270 82 286 94 282 Z', kind: 'shape' },
    { d: 'M314 214 C332 200 340 218 334 244 C329 270 318 286 306 282 Z', kind: 'shape' },
    { d: 'M200 46 C118 46 82 112 85 204 C87 286 106 342 148 386 C174 414 226 414 252 386 C294 342 313 286 315 204 C318 112 282 46 200 46 Z', kind: 'shape' },
    // Linha do cabelo
    { d: 'M86 190 C96 140 128 106 200 98 C272 106 304 140 314 190', kind: 'line' },
    ...par('M112 184 C128 168 152 166 174 178', FW),
    ...par('M116 210 C130 194 156 194 170 212 C154 222 130 222 116 210 Z', FW),
    ...par('M134 208 C134 199 152 199 152 208 C152 218 134 218 134 208 Z', FW),
    ...par('M186 208 C186 240 178 262 170 278 C168 290 180 294 188 288', FW),
    { d: 'M188 290 C194 297 206 297 212 290', kind: 'line' },
    { d: 'M156 342 C172 332 188 324 200 331 C212 324 228 332 244 342 C228 366 214 372 200 372 C186 372 172 366 156 342 Z', kind: 'line' },
    { d: 'M156 342 C178 346 190 342 200 345 C210 342 222 346 244 342', kind: 'line' },
    ...par('M160 292 C150 308 146 320 146 332', FW),
  ],
};

const PERFIL: Figure = {
  width: FW,
  height: FH,
  paths: [
    {
      d: 'M190 46 C262 44 296 88 300 138 C301 158 298 172 296 184 C300 210 318 240 332 262 C340 276 330 288 310 292 C306 302 309 312 316 322 C320 332 314 338 306 341 C312 348 314 358 306 366 C300 374 303 382 307 392 C310 412 292 424 266 418 C250 414 244 420 242 434 C240 458 248 480 262 504 L112 504 C122 462 118 420 104 382 C84 344 58 300 54 226 C50 120 108 48 190 46 Z',
      kind: 'shape',
    },
    { d: 'M276 84 C236 106 214 142 208 190 C204 206 190 208 180 200', kind: 'line' },
    { d: 'M104 382 C118 366 130 340 140 312', kind: 'line' },
    { d: 'M242 420 C210 408 184 384 172 350', kind: 'line' },
    { d: 'M162 218 C142 206 128 222 134 246 C138 270 150 288 162 280 C172 270 166 258 172 246 C176 234 174 224 162 218 Z', kind: 'line' },
    { d: 'M158 232 C148 230 146 244 154 252', kind: 'line' },
    { d: 'M240 178 C256 164 276 164 292 174', kind: 'line' },
    { d: 'M248 210 C260 196 276 196 286 204 C284 214 264 220 248 210 Z', kind: 'line' },
    { d: 'M276 200 C270 206 272 212 278 214', kind: 'line' },
    { d: 'M310 292 C298 294 292 286 298 276', kind: 'line' },
    { d: 'M306 341 C294 342 284 344 276 350', kind: 'line' },
    { d: 'M286 296 C276 310 270 320 268 334', kind: 'line' },
  ],
};

const BW = 300;
const BH = 700;
/** Metade esquerda do contorno do corpo, do pescoço à virilha. */
const MEIO =
  'C134 112 130 120 118 126 C100 132 88 138 84 156 C78 182 76 208 70 234 C64 264 58 300 53 334 C46 350 42 368 50 382 C57 388 63 374 67 358 C68 350 68 344 69 336 C78 304 88 272 92 242 C95 222 98 204 101 190 C102 216 110 238 111 262 C109 286 99 306 97 332 C95 382 103 430 108 482 C102 524 108 574 117 630 C115 646 104 660 108 670 C116 677 132 674 134 662 C133 640 134 618 137 590 C141 552 139 522 138 486 C142 440 146 400 149 356';
const inverso = (d: string): string => {
  // O lado direito é o esquerdo espelhado e percorrido ao contrário.
  const n = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const pts: [number, number][] = [[134, 92]];
  for (let i = 0; i < n.length; i += 2) pts.push([n[i], n[i + 1]]);
  const r = pts.reverse().map(([x, y]) => `${BW - x} ${y}`);
  const out = [`L${r[0]}`];
  for (let i = 1; i < r.length; i += 3) out.push(`C${r[i]} ${r[i + 1]} ${r[i + 2]}`);
  return out.join(' ');
};
const CORPO: FigurePath[] = [
  { d: `M134 92 ${MEIO} ${inverso(MEIO)} Z`, kind: 'shape' },
  { d: 'M150 22 C128 22 122 42 124 62 C126 84 138 100 150 100 C162 100 174 84 176 62 C178 42 172 22 150 22 Z', kind: 'shape' },
];

const BODY_FRONT: Figure = {
  width: BW,
  height: BH,
  paths: [
    ...CORPO,
    ...par('M144 136 C130 138 116 136 104 140', BW),
    ...par('M106 202 C112 218 134 220 146 206', BW),
    { d: 'M150 286 C147 288 147 293 150 295 C153 293 153 288 150 286 Z', kind: 'line' },
    ...par('M104 330 C120 338 138 346 148 356', BW),
    ...par('M114 486 C120 494 128 494 134 486', BW),
  ],
};

const BODY_BACK: Figure = {
  width: BW,
  height: BH,
  paths: [
    ...CORPO,
    { d: 'M150 108 L150 310', kind: 'line' },
    ...par('M112 160 C116 184 126 200 140 206', BW),
    { d: 'M150 316 L150 358', kind: 'line' },
    ...par('M102 372 C116 382 138 380 149 360', BW),
    ...par('M112 484 C120 490 128 490 136 484', BW),
    ...par('M116 540 C122 558 130 558 136 544', BW),
  ],
};

const FIGURES: Record<MapView, Figure> = {
  FACE_FRONT,
  FACE_RIGHT: PERFIL,
  FACE_LEFT: { ...PERFIL, paths: PERFIL.paths.map((p) => ({ ...p, d: mirrorPath(p.d, FW) })) },
  BODY_FRONT,
  BODY_BACK,
};

export const figureOf = (view: MapView): Figure => FIGURES[view];
