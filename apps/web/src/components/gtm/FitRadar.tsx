import type { FitDimensionBreakdown } from '@vision/gtm-contract';
import { Radar } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/cn';

const GRID_RINGS = [0.25, 0.5, 0.75, 1] as const;

const DIMENSION_LABELS: Record<string, string> = {
  skills: 'Skills',
  experience: 'Experience',
  company_stage: 'Stage',
  industry: 'Industry',
  location: 'Location',
  activity: 'Activity',
  role: 'Role',
};

function formatDimensionLabel(dim: string): string {
  return DIMENSION_LABELS[dim] ?? dim.replace(/_/g, ' ');
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function axisPoint(cx: number, cy: number, r: number, angle: number) {
  return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
}

function polygonPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  return (
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ') +
    ' Z'
  );
}

function strokeColorForScore(score: number): string {
  if (score >= 75) return 'var(--success-text)';
  if (score >= 50) return 'var(--primary)';
  if (score >= 30) return 'var(--warning-text)';
  return 'var(--danger)';
}

export interface FitRadarProps {
  /** Tri-state per-dimension breakdown from `@vision/gtm-contract` `FitScoreResult`. */
  breakdown: readonly FitDimensionBreakdown[];
  totalScore?: number;
  size?: number;
  label?: string;
  showLegend?: boolean;
  className?: string;
}

/**
 * Elephant FitRadar for multi-dimension ICP scoring:
 * - `scored`: plotted at its resolved 0-100 radius with a solid vertex dot.
 * - `unknown`: plotted at its resolved fallback (or neutral 50%) with a hollow amber ring.
 * - `not_applicable`: plotted at 0 radius with a muted cross marker and 0 effective weight.
 */
export function FitRadar({
  breakdown,
  totalScore,
  size = 230,
  label,
  showLegend = true,
  className,
}: FitRadarProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    if (reducedMotion) {
      setDrawn(true);
      return;
    }
    setDrawn(false);
    const raf = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(raf);
  }, [reducedMotion, breakdown]);

  const n = breakdown.length;
  if (n === 0) {
    return (
      <EmptyState
        icon={Radar}
        title="No fit breakdown yet"
        description="Run ICP fit scoring to inspect each dimension."
        className={cn('py-8', className)}
      />
    );
  }

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.28;
  const labelR = size * 0.42;
  const startAngle = -Math.PI / 2;
  const step = (Math.PI * 2) / n;

  const computedTotal =
    totalScore ??
    Math.round(
      breakdown.reduce((sum, item) => sum + item.weighted_contribution, 0),
    );
  const color = strokeColorForScore(computedTotal);

  const dataPoints = breakdown.map((item, i) => {
    const state = item.input.state;
    const rawValue =
      state === 'scored'
        ? item.input.score
        : state === 'unknown'
          ? (item.resolved_score ?? 45)
          : 0;
    const radius = (clamp(rawValue, 0, 100) / 100) * maxR;
    return {
      point: axisPoint(cx, cy, radius, startAngle + i * step),
      state,
      rawValue,
      item,
    };
  });

  const dataPath = polygonPath(dataPoints.map((d) => d.point));
  const summary = breakdown
    .map((item) => {
      const name = formatDimensionLabel(item.dimension);
      if (item.input.state === 'scored') return `${name} ${Math.round(item.input.score)}`;
      if (item.input.state === 'unknown') return `${name} unknown`;
      return `${name} N/A`;
    })
    .join(', ');

  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <div
        className="relative"
        style={{ width: size, height: size }}
        role="img"
        aria-label={`Tri-state fit radar${label ? ` for ${label}` : ''} (score ${computedTotal}): ${summary}`}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="overflow-visible"
        >
          {GRID_RINGS.map((frac) => (
            <path
              key={frac}
              d={polygonPath(
                Array.from({ length: n }, (_, i) =>
                  axisPoint(cx, cy, maxR * frac, startAngle + i * step),
                ),
              )}
              fill="none"
              stroke="var(--border)"
              strokeWidth={1}
            />
          ))}
          {breakdown.map((item, i) => {
            const edge = axisPoint(cx, cy, maxR, startAngle + i * step);
            const isNa = item.input.state === 'not_applicable';
            return (
              <line
                key={item.dimension}
                x1={cx}
                y1={cy}
                x2={edge.x}
                y2={edge.y}
                stroke="var(--border)"
                strokeDasharray={isNa ? '3 3' : undefined}
                strokeWidth={1}
              />
            );
          })}
          <path
            d={dataPath}
            fill={color}
            fillOpacity={drawn ? 0.18 : 0}
            style={{
              transition: reducedMotion ? 'none' : 'fill-opacity 450ms ease-out 200ms',
            }}
          />
          <path
            d={dataPath}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={drawn ? 0 : 1}
            style={{
              transition: reducedMotion
                ? 'none'
                : 'stroke-dashoffset 700ms cubic-bezier(0.22,1,0.36,1)',
            }}
          />
          {dataPoints.map(({ point, state, item }) => {
            if (state === 'scored') {
              return (
                <circle
                  key={item.dimension}
                  cx={point.x}
                  cy={point.y}
                  r={3.5}
                  fill={color}
                  opacity={drawn ? 1 : 0}
                />
              );
            }
            if (state === 'unknown') {
              return (
                <circle
                  key={item.dimension}
                  cx={point.x}
                  cy={point.y}
                  r={4}
                  fill="var(--card)"
                  stroke="var(--warning-text)"
                  strokeWidth={2}
                  opacity={drawn ? 1 : 0}
                />
              );
            }
            return (
              <circle
                key={item.dimension}
                cx={point.x}
                cy={point.y}
                r={3}
                fill="var(--muted)"
                stroke="var(--muted-foreground)"
                strokeWidth={1.5}
                opacity={drawn ? 1 : 0}
              />
            );
          })}
        </svg>

        {breakdown.map((item, i) => {
          const p = axisPoint(cx, cy, labelR, startAngle + i * step);
          const state = item.input.state;
          return (
            <div
              key={item.dimension}
              className="absolute w-20 -translate-x-1/2 -translate-y-1/2 text-center text-[0.65rem] font-semibold uppercase leading-tight tracking-wide text-muted-foreground"
              style={{ left: p.x, top: p.y }}
            >
              <span className="block">{formatDimensionLabel(item.dimension)}</span>
              <span
                className={cn(
                  'font-mono text-[0.625rem]',
                  state === 'scored' && 'text-heading',
                  state === 'unknown' && 'text-warning-text',
                  state === 'not_applicable' && 'text-muted-foreground',
                )}
              >
                {state === 'scored'
                  ? `${Math.round(item.input.score)}`
                  : state === 'unknown'
                    ? 'Unknown'
                    : 'N/A'}
              </span>
            </div>
          );
        })}
      </div>

      {showLegend ? (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <Badge
            tone="neutral"
            className="rounded-[6px] bg-accent font-mono text-accent-foreground"
          >
            Fit {computedTotal}/100
          </Badge>
          <Badge tone="success" className="rounded-[6px]">
            Scored ({breakdown.filter((b) => b.input.state === 'scored').length})
          </Badge>
          <Badge tone="warning" className="rounded-[6px]">
            Unknown ({breakdown.filter((b) => b.input.state === 'unknown').length})
          </Badge>
          <Badge tone="neutral" className="rounded-[6px]">
            N/A ({breakdown.filter((b) => b.input.state === 'not_applicable').length})
          </Badge>
        </div>
      ) : null}
    </div>
  );
}
