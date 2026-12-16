'use client';

import { pointColors, quantityText, VIEWS, type MapPoint, type MapView } from '@/lib/aesthetic';
import { figureOf } from '@/lib/aesthetic-figures';

/**
 * Um desenho do mapa com os pontos dele. Os números seguem a ordem do mapa
 * inteiro, para bater com a tabela. Sem `onMark`, é só leitura.
 */
export function MapFigure({
  view,
  points,
  selected,
  onMark,
  onSelect,
  numbers = true,
  className = '',
}: {
  view: MapView;
  points: readonly MapPoint[];
  selected?: number | null;
  onMark?: (x: number, y: number) => void;
  onSelect?: (index: number) => void;
  numbers?: boolean;
  className?: string;
}) {
  const f = figureOf(view);
  const cores = pointColors(points);
  const raio = f.width * 0.024;
  return (
    <svg
      viewBox={`0 0 ${f.width} ${f.height}`}
      role="img"
      aria-label={`${VIEWS[view]}, pontos marcados: ${points.filter((p) => p.view === view).length}`}
      className={`${className} ${onMark ? 'cursor-crosshair touch-manipulation' : ''}`}
      onClick={
        onMark
          ? (e) => {
              const c = e.currentTarget.getBoundingClientRect();
              // O desenho é centralizado dentro da caixa: desconta a sobra dos lados.
              const escala = Math.min(c.width / f.width, c.height / f.height);
              const x = ((e.clientX - c.left - (c.width - f.width * escala) / 2) / (f.width * escala)) * 1000;
              const y = ((e.clientY - c.top - (c.height - f.height * escala) / 2) / (f.height * escala)) * 1000;
              if (x >= 0 && x <= 1000 && y >= 0 && y <= 1000) onMark(Math.round(x), Math.round(y));
            }
          : undefined
      }
    >
      {f.paths.map((p, i) => (
        <path key={i} d={p.d} strokeLinecap="round" strokeLinejoin="round" strokeWidth={p.kind === 'shape' ? 1.8 : 1.2} className={p.kind === 'shape' ? 'fill-surface-alt stroke-muted-foreground' : 'fill-none stroke-muted-foreground/70'} />
      ))}
      {points.map((p, i) => {
        if (p.view !== view) return null;
        const cx = (p.x / 1000) * f.width;
        const cy = (p.y / 1000) * f.height;
        return (
          <g
            key={i}
            className={onSelect ? 'cursor-pointer' : undefined}
            onClick={
              onSelect
                ? (e) => {
                    e.stopPropagation();
                    onSelect(i);
                  }
                : undefined
            }
          >
            <title>{`${i + 1}. ${p.region ?? ''} ${p.productName} ${quantityText(p.quantity, p.unit)}`}</title>
            {p.shape === 'AREA' && (
              <circle cx={cx} cy={cy} r={((p.radius ?? 60) / 1000) * f.width} fill={cores[i]} fillOpacity={0.18} stroke={cores[i]} strokeDasharray="4 3" className={onMark ? 'pointer-events-none' : undefined} />
            )}
            {selected === i && <circle cx={cx} cy={cy} r={raio * 1.6} fill="none" stroke={cores[i]} strokeWidth={2} />}
            <circle cx={cx} cy={cy} r={numbers ? raio : raio * 0.8} fill={cores[i]} stroke="#fff" strokeWidth={1.2} />
            {numbers && (
              <text x={cx} y={cy} fill="#fff" fontSize={raio * 1.15} fontWeight={700} textAnchor="middle" dominantBaseline="central" className="pointer-events-none select-none">
                {i + 1}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
