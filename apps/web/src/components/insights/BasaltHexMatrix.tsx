import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { cn } from '@/lib/cn';
import { prefersReducedMotion } from '@/lib/motion';

// ============================================================================
// Basalt Obsidian Telemetry Palette (Pure Elephant & Rain, Zero Purple)
// ============================================================================

export const BASALT_PALETTE = {
  bg: '#0E1114',
  surface: '#151A1F',
  raised: '#1D242B',
  border: '#232A31',
  line: '#262E36',
  lineSoft: '#1C2329',
  fg: '#E9ECEE',
  fgMuted: '#A7B0B8',
  fgDim: '#7E8993',
  tier0: '#C2CAD0',
  tier1: '#6E9CC9',
  tier2: '#5E6A75',
  outlineHot: '#FF9A62',
  pousse: '#C7DF4E',
} as const;

export const HEX_SWATCH_CLIP_PATH =
  'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)' as const;

const DEFAULT_TIER_COLORS: readonly [string, string, string] = [
  BASALT_PALETTE.tier0,
  BASALT_PALETTE.tier1,
  BASALT_PALETTE.tier2,
];

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

// ============================================================================
// Pure Unit-Testable Basalt Hexagonal Geometry & Opacity Math
// ============================================================================

export interface HexGridLayout {
  /** Number of columns chosen by the Basalt density solver. */
  cols: number;
  /** Number of rows required for `count` cells. */
  rows: number;
  /** Basalt-compatible short alias for columns. */
  c: number;
  /** Basalt-compatible short alias for rows. */
  r: number;
  /** Flat-to-flat width of each pointy-top hexagon. */
  w: number;
  /** Point-to-point height of each pointy-top hexagon (w * 1.1547). */
  h: number;
  /** Circumradius of each pointy-top hexagon (h / 2). */
  radius: number;
  /** Inter-cell gap in pixels. */
  gap: number;
  /** Horizontal center-to-center pitch. */
  sx: number;
  /** Vertical row-to-row center pitch. */
  sy: number;
  /** Total bounding width consumed by the honeycomb. */
  usedW: number;
  /** Total bounding height consumed by the honeycomb. */
  usedH: number;
  /** Horizontal centering offset inside width. */
  ox: number;
  /** Vertical centering offset inside height. */
  oy: number;
  /** True when the c=40 fallback was selected. */
  fallback: boolean;
}

/**
 * Exact Basalt hexagonal density solver: scans column counts c in [8..90] to
 * find the largest pointy-top hexagon width `w > 3` whose rows fit inside `H`.
 */
export function solveHexGridLayout(
  count: number,
  width: number,
  height: number,
  gap = 2,
): HexGridLayout {
  const safeCount = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));
  const safeW = Number.isFinite(width) && width > 0 ? width : 560;
  const safeH = Number.isFinite(height) && height > 0 ? height : 200;
  const g = Number.isFinite(gap) && gap >= 0 ? gap : 2;

  let best: { c: number; r: number; w: number; h: number } | null = null;
  for (let c = 8; c <= 90; c += 1) {
    const w = safeW / (c + 0.5) - g;
    const r = Math.ceil(safeCount / c);
    const h = w * 1.1547;
    const need = r * (h * 0.75 + g * 0.87) + h * 0.25;
    if (w > 3 && need <= safeH && (!best || w > best.w)) {
      best = { c, r, w, h };
    }
  }

  const chosen = best ?? {
    c: 40,
    r: Math.ceil(safeCount / 40),
    w: 8,
    h: 9.2,
  };

  const sx = chosen.w + g;
  const sy = chosen.h * 0.75 + g * 0.87;
  const usedW = chosen.c * sx + sx / 2 - g;
  const usedH = chosen.r * sy + chosen.h * 0.25;
  const ox = (safeW - usedW) / 2;
  const oy = (safeH - usedH) / 2;

  return {
    cols: chosen.c,
    rows: chosen.r,
    c: chosen.c,
    r: chosen.r,
    w: chosen.w,
    h: chosen.h,
    radius: chosen.h / 2,
    gap: g,
    sx,
    sy,
    usedW,
    usedH,
    ox,
    oy,
    fallback: best === null,
  };
}

/**
 * Emits the 6 pointy-top SVG polygon coordinates for a regular hexagon centered
 * at `(cx, cy)` with circumradius `radius`, starting from the top vertex (-90 deg).
 */
export function computeHexPolygonPoints(cx: number, cy: number, radius: number): string {
  const safeCx = Number.isFinite(cx) ? cx : 0;
  const safeCy = Number.isFinite(cy) ? cy : 0;
  const safeR = Number.isFinite(radius) && radius > 0 ? radius : 0;

  const vertices: string[] = [];
  for (let k = 0; k < 6; k += 1) {
    const angle = (Math.PI / 3) * k - Math.PI / 2;
    const x = safeCx + Math.cos(angle) * safeR;
    const y = safeCy + Math.sin(angle) * safeR;
    vertices.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return vertices.join(' ');
}

/**
 * Exact Basalt exponential recency brightness formula:
 * `0.3 + 0.7 * (1 - Math.exp(-Math.max(0, recency) / 8))`, clamped to [0.30, 1.00].
 */
export function computeHexRecencyOpacity(recency: number): number {
  const safe = Number.isFinite(recency) ? Math.max(0, recency) : 0;
  const raw = 0.3 + 0.7 * (1 - Math.exp(-safe / 8));
  return clamp(raw, 0.3, 1);
}

// ============================================================================
// CountUpNumber (520ms Cubic Ease-Out Animated KPI Formatter)
// ============================================================================

export interface CountUpNumberProps {
  value: number;
  decimals?: number | undefined;
  prefix?: string | undefined;
  suffix?: string | undefined;
  durationMs?: number | undefined;
  format?: ((value: number) => string) | undefined;
  className?: string | undefined;
}

function formatCountValue(
  value: number,
  decimals: number,
  prefix: string,
  suffix: string,
  format?: (v: number) => string,
): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (format) return format(safe);
  const formatted =
    decimals > 0
      ? safe.toFixed(decimals)
      : Math.round(safe).toLocaleString('en-US');
  return `${prefix}${formatted}${suffix}`;
}

export function CountUpNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  durationMs = 520,
  format,
  className,
}: CountUpNumberProps) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const reduced = prefersReducedMotion();
  const [displayValue, setDisplayValue] = useState<number>(() => (reduced ? safeTarget : 0));
  const currentRef = useRef<number>(reduced ? safeTarget : 0);

  useEffect(() => {
    if (reduced || durationMs <= 0) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const from = currentRef.current;
    const delta = safeTarget - from;
    if (Math.abs(delta) < 1e-6) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    let rafId = 0;
    const startTs = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTs;
      const progress = clamp(elapsed / durationMs, 0, 1);
      // Cubic ease-out: 1 - (1 - t)^3
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + delta * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplayValue(safeTarget);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [durationMs, reduced, safeTarget]);

  const targetFormatted = formatCountValue(safeTarget, decimals, prefix, suffix, format);
  const shownFormatted = formatCountValue(displayValue, decimals, prefix, suffix, format);

  return (
    <span
      className={cn('tabular-nums', className)}
      data-target-value={targetFormatted}
    >
      {shownFormatted}
    </span>
  );
}

// ============================================================================
// BasaltMiniHexStrip (Compact 15x4 = 60-Cell Inline Hex Telemetry Strip)
// ============================================================================

export interface BasaltMiniHexSegment {
  value: number;
  color: string;
  label?: string | undefined;
}

export interface BasaltMiniHexStripProps {
  segments: readonly BasaltMiniHexSegment[];
  hotCount?: number | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

export function BasaltMiniHexStrip({
  segments,
  hotCount = 0,
  ariaLabel = 'Compact hexagonal telemetry strip',
  className,
}: BasaltMiniHexStripProps) {
  const C = 15;
  const R = 4;
  const totalCells = C * R;

  const cells = useMemo(() => {
    const cleanSegments = segments.filter((s) => Number.isFinite(s.value) && s.value > 0);
    const total = cleanSegments.reduce((sum, s) => sum + s.value, 0);

    const colors: string[] = [];
    if (total <= 0 || cleanSegments.length === 0) {
      for (let i = 0; i < totalCells; i += 1) {
        colors.push(BASALT_PALETTE.tier2);
      }
    } else {
      const exact = cleanSegments.map((s) => (s.value / total) * totalCells);
      const whole = exact.map((v) => Math.floor(v));
      let remainder = totalCells - whole.reduce((sum, n) => sum + n, 0);
      const order = exact
        .map((v, idx) => ({ frac: v - Math.floor(v), idx }))
        .sort((a, b) => b.frac - a.frac);
      for (const entry of order) {
        if (remainder <= 0) break;
        whole[entry.idx] = (whole[entry.idx] ?? 0) + 1;
        remainder -= 1;
      }
      cleanSegments.forEach((seg, segIdx) => {
        const count = whole[segIdx] ?? 0;
        for (let k = 0; k < count; k += 1) {
          colors.push(seg.color);
        }
      });
    }

    const w = 10;
    const h = w * 1.1547;
    const sx = w + 1.6;
    const sy = h * 0.75 + 1.4;
    const clampedHot = clamp(Math.round(hotCount), 0, totalCells);
    const hotStart = totalCells - clampedHot;

    const out: Array<{ idx: number; points: string; fill: string; hot: boolean; empty: boolean }> = [];
    let i = 0;
    for (let r = 0; r < R; r += 1) {
      for (let c = 0; c < C; c += 1) {
        const cx = w / 2 + c * sx + (r % 2 === 1 ? sx / 2 : 0);
        const cy = h / 2 + r * sy;
        out.push({
          idx: i,
          points: computeHexPolygonPoints(cx, cy, h / 2),
          fill: colors[i] ?? BASALT_PALETTE.tier2,
          hot: i >= hotStart && clampedHot > 0,
          empty: total <= 0,
        });
        i += 1;
      }
    }

    return {
      items: out,
      viewW: Number((C * sx + sx / 2).toFixed(1)),
      viewH: Number(((R - 1) * sy + h).toFixed(1)),
    };
  }, [hotCount, segments, totalCells]);

  return (
    <svg
      viewBox={`0 0 ${cells.viewW} ${cells.viewH}`}
      preserveAspectRatio="xMinYMax meet"
      role="img"
      aria-label={ariaLabel}
      className={cn('block h-full w-full select-none', className)}
    >
      {cells.items.map((cell) => (
        <polygon
          key={cell.idx}
          data-mini-hex-idx={cell.idx}
          points={cell.points}
          fill={cell.fill}
          fillOpacity={cell.empty ? 0.42 : 0.88}
          stroke={cell.hot ? BASALT_PALETTE.outlineHot : 'transparent'}
          strokeWidth={cell.hot ? 1.1 : 0}
        />
      ))}
    </svg>
  );
}

// ============================================================================
// BasaltSparkline (Scrubbable SVG Sparkline with Crosshair & Readout Pill)
// ============================================================================

export interface BasaltSparklineProps {
  values: readonly (number | null)[];
  labels?: readonly string[] | undefined;
  color?: string | undefined;
  height?: number | undefined;
  unit?: string | undefined;
  formatValue?: ((value: number) => string) | undefined;
  ariaLabel?: string | undefined;
  tone?: 'adaptive' | 'obsidian' | undefined;
  className?: string | undefined;
}

interface SparkSegment {
  points: string;
  areaPoints: string;
}

export function BasaltSparkline({
  values,
  labels,
  color = BASALT_PALETTE.outlineHot,
  height = 36,
  unit = '',
  formatValue,
  ariaLabel = 'Velocity sparkline',
  tone = 'adaptive',
  className,
}: BasaltSparklineProps) {
  const gradId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { segments, maxVal, normalizedY } = useMemo(() => {
    const numeric = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const peak = numeric.length > 0 ? Math.max(...numeric) : 1;
    const computedMax = Math.max(1, peak * 1.15);
    const n = values.length;

    const toY = (v: number): number => clamp(100 - 4 - (Math.max(0, v) / computedMax) * 90, 2, 98);

    const groups: Array<Array<{ x: number; y: number }>> = [];
    let current: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < n; i += 1) {
      const sample = values[i];
      if (sample === null || sample === undefined || !Number.isFinite(sample)) {
        if (current.length > 0) {
          groups.push(current);
          current = [];
        }
        continue;
      }
      const x = n > 1 ? (i / (n - 1)) * 100 : 50;
      current.push({ x, y: toY(sample) });
    }
    if (current.length > 0) groups.push(current);

    const built: SparkSegment[] = groups.map((pts) => {
      const safePts =
        pts.length === 1 && pts[0]
          ? [pts[0], { x: Math.min(100, pts[0].x + 0.5), y: pts[0].y }]
          : pts;
      const str = safePts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
      const firstX = safePts[0]?.x.toFixed(2) ?? '0';
      const lastX = safePts[safePts.length - 1]?.x.toFixed(2) ?? '100';
      return {
        points: str,
        areaPoints: `${firstX},100 ${str} ${lastX},100`,
      };
    });

    return {
      segments: built,
      maxVal: computedMax,
      normalizedY: toY,
    };
  }, [values]);

  const updateHoverFromClientX = useCallback(
    (clientX: number) => {
      const n = values.length;
      if (n === 0) return;
      const svg = svgRef.current;
      const rect = svg?.getBoundingClientRect();
      if (!rect || rect.width <= 0) {
        const fallbackIdx =
          clientX > 0 ? clamp(Math.round((clientX / 100) * (n - 1)), 0, n - 1) : Math.floor((n - 1) / 2);
        setHoverIdx(fallbackIdx);
        return;
      }
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      setHoverIdx(clamp(Math.round(ratio * (n - 1)), 0, n - 1));
    },
    [values.length],
  );

  const handlePointer = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      updateHoverFromClientX(event.clientX);
    },
    [updateHoverFromClientX],
  );

  const handleMouse = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      updateHoverFromClientX(event.clientX);
    },
    [updateHoverFromClientX],
  );

  const clearHover = useCallback(() => setHoverIdx(null), []);

  const hoveredSample = hoverIdx !== null ? (values[hoverIdx] ?? null) : null;
  const hoveredX =
    hoverIdx !== null && values.length > 1
      ? (hoverIdx / (values.length - 1)) * 100
      : 50;
  const hoveredY = hoveredSample !== null ? normalizedY(hoveredSample) : null;
  const hoveredLabel = hoverIdx !== null ? labels?.[hoverIdx] : undefined;

  const formattedHover = useMemo(() => {
    if (hoverIdx === null) return '';
    if (hoveredSample === null) {
      return hoveredLabel ? `idle · ${hoveredLabel}` : 'idle';
    }
    const numText = formatValue
      ? formatValue(hoveredSample)
      : `${Math.round(hoveredSample).toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`;
    return hoveredLabel ? `${numText} · ${hoveredLabel}` : numText;
  }, [formatValue, hoverIdx, hoveredLabel, hoveredSample, unit]);

  const baseStroke = tone === 'obsidian' ? BASALT_PALETTE.line : 'var(--border)';
  const guideStroke = tone === 'obsidian' ? BASALT_PALETTE.fgDim : 'var(--muted-foreground)';

  return (
    <div
      className={cn('relative w-full select-none', className)}
      style={{ height }}
      onPointerDown={handlePointer}
      onPointerMove={handlePointer}
      onMouseMove={handleMouse}
      onPointerLeave={clearHover}
      onPointerCancel={clearHover}
      onMouseLeave={clearHover}
      data-testid="basalt-sparkline"
    >
      <svg
        ref={svgRef}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
        data-max={maxVal.toFixed(2)}
        className="block h-full w-full overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1="0"
          y1="100"
          x2="100"
          y2="100"
          stroke={baseStroke}
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {segments.map((seg, idx) => (
          <g key={idx}>
            <polygon points={seg.areaPoints} fill={`url(#${gradId})`} />
            <polyline
              points={seg.points}
              fill="none"
              stroke={color}
              strokeWidth="1.6"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>

      {hoverIdx !== null ? (
        <div
          aria-live="polite"
          data-testid="basalt-sparkline-readout"
          className="pointer-events-none absolute inset-y-0"
          style={{ left: `${hoveredX.toFixed(2)}%` }}
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 block w-px"
            style={{ backgroundColor: guideStroke }}
          />
          {hoveredY !== null ? (
            <span
              aria-hidden="true"
              className="absolute -left-[3px] -mt-[3px] block size-[7px] rounded-full"
              style={{ top: `${hoveredY.toFixed(2)}%`, backgroundColor: color }}
            />
          ) : null}
          <span
            className={cn(
              'absolute -top-6 whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] leading-none shadow-sm tabular-nums',
              hoveredX > 58 ? 'right-1.5' : 'left-1.5',
              tone === 'obsidian'
                ? 'border-[#2A333C] bg-[#151A1F] text-[#E9ECEE]'
                : 'border-border-strong bg-card text-heading',
            )}
          >
            {formattedHover}
          </span>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================================
// BasaltHexMatrix (Full Interactive Obsidian Honeycomb Telemetry Matrix)
// ============================================================================

export type BasaltHexTier = 0 | 1 | 2;

export interface BasaltHexCell {
  id: string;
  tier: BasaltHexTier;
  recency: number;
  hot?: boolean | undefined;
  label: string;
  category: string;
  metric: string;
  detail?: string | undefined;
  entityKind?:
    | 'deal'
    | 'contact'
    | 'company'
    | 'draft'
    | 'thread'
    | 'event'
    | 'landing'
    | 'envelope'
    | 'video'
    | 'skill'
    | 'workflow'
    | 'signal'
    | undefined;
  entityId?: string | undefined;
  route?: string | undefined;
}

export interface BasaltHexTierSpec {
  tier: BasaltHexTier;
  label: string;
  percent?: number | undefined;
  color?: string | undefined;
}

export interface BasaltHexModeOption {
  id: string;
  label: string;
}

export interface BasaltHexMatrixProps {
  title: string;
  cells: readonly BasaltHexCell[];
  totalCount?: number | undefined;
  unitLabel?: string | undefined;
  tiers: readonly [BasaltHexTierSpec, BasaltHexTierSpec, BasaltHexTierSpec];
  modes?: readonly BasaltHexModeOption[] | undefined;
  activeMode?: string | undefined;
  onModeChange?: ((modeId: string) => void) | undefined;
  outlineLegendLabel?: string | undefined;
  onSelectCell?: ((cell: BasaltHexCell, index: number) => void) | undefined;
  height?: number | undefined;
  isRefreshing?: boolean | undefined;
  statusText?: string | undefined;
  className?: string | undefined;
  testId?: string | undefined;
}

interface PositionedHex {
  idx: number;
  cx: number;
  cy: number;
  points: string;
}

export function BasaltHexMatrix({
  title,
  cells,
  totalCount,
  unitLabel = 'signals',
  tiers,
  modes,
  activeMode,
  onModeChange,
  outlineLegendLabel = 'needs action',
  onSelectCell,
  height = 204,
  isRefreshing = false,
  statusText,
  className,
  testId = 'basalt-hex-matrix',
}: BasaltHexMatrixProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: 640,
    height,
  });
  const [eased, setEased] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const reducedMotion = prefersReducedMotion();

  // Keep height prop synced if no ResizeObserver measurement overrides it
  useEffect(() => {
    setBoxSize((prev) => (prev.height === height ? prev : { ...prev, height }));
  }, [height]);

  // Responsive ResizeObserver matching Basalt's adaptive grid refit
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      if (w > 40 && h > 40) {
        setBoxSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        measure();
        return;
      }
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w > 40 && h > 40) {
        setBoxSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layoutKey = `${cells.length}|${boxSize.width}x${boxSize.height}`;

  // Double-rAF transition enablement: mount/resize paints immediately; later updates ease
  useEffect(() => {
    setEased(false);
    if (reducedMotion) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setEased(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [layoutKey, reducedMotion]);

  // Clear hover if cell array shrinks underneath pointer
  useEffect(() => {
    if (hoveredIdx !== null && hoveredIdx >= cells.length) {
      setHoveredIdx(null);
    }
  }, [cells.length, hoveredIdx]);

  const tierColors = useMemo<Record<BasaltHexTier, string>>(() => {
    const map: Record<BasaltHexTier, string> = {
      0: DEFAULT_TIER_COLORS[0],
      1: DEFAULT_TIER_COLORS[1],
      2: DEFAULT_TIER_COLORS[2],
    };
    for (const spec of tiers) {
      if (spec.color) {
        map[spec.tier] = spec.color;
      }
    }
    return map;
  }, [tiers]);

  const computedTierPercents = useMemo<Record<BasaltHexTier, number>>(() => {
    const counts: Record<BasaltHexTier, number> = { 0: 0, 1: 0, 2: 0 };
    for (const cell of cells) {
      counts[cell.tier] += 1;
    }
    const denom = Math.max(1, cells.length);
    return {
      0: (counts[0] / denom) * 100,
      1: (counts[1] / denom) * 100,
      2: (counts[2] / denom) * 100,
    };
  }, [cells]);

  const layout = useMemo(
    () => solveHexGridLayout(cells.length, boxSize.width, boxSize.height, 2),
    [boxSize.height, boxSize.width, cells.length],
  );

  const hexGeometries = useMemo<PositionedHex[]>(() => {
    const out: PositionedHex[] = [];
    for (let i = 0; i < cells.length; i += 1) {
      const row = Math.floor(i / layout.cols);
      const col = i % layout.cols;
      const cx = layout.ox + layout.w / 2 + col * layout.sx + (row % 2 === 1 ? layout.sx / 2 : 0);
      const cy = layout.oy + layout.h / 2 + row * layout.sy;
      out.push({
        idx: i,
        cx,
        cy,
        points: computeHexPolygonPoints(cx, cy, layout.radius),
      });
    }
    return out;
  }, [cells.length, layout]);

  const readHexIndexFromTarget = useCallback((target: EventTarget | null): number | null => {
    if (!target || typeof (target as Element).closest !== 'function') return null;
    const poly = (target as Element).closest('polygon[data-hex-idx]');
    if (!poly) return null;
    const raw = poly.getAttribute('data-hex-idx');
    if (raw === null) return null;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed >= cells.length) return null;
    return parsed;
  }, [cells.length]);

  const handleInspectTarget = useCallback(
    (target: EventTarget | null) => {
      const idx = readHexIndexFromTarget(target);
      if (idx === null) return;
      setHoveredIdx((prev) => (prev === idx ? prev : idx));
    },
    [readHexIndexFromTarget],
  );

  const handleSvgPointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      handleInspectTarget(event.target);
    },
    [handleInspectTarget],
  );

  const handleSvgMouseOver = useCallback(
    (event: MouseEvent<SVGSVGElement>) => {
      handleInspectTarget(event.target);
    },
    [handleInspectTarget],
  );

  const handleSvgLeave = useCallback(() => {
    setHoveredIdx(null);
  }, []);

  const handleSvgClick = useCallback(
    (event: MouseEvent<SVGSVGElement>) => {
      const idx = readHexIndexFromTarget(event.target);
      if (idx === null) return;
      const cell = cells[idx];
      if (!cell) return;
      onSelectCell?.(cell, idx);
    },
    [cells, onSelectCell, readHexIndexFromTarget],
  );

  const hoveredCell = hoveredIdx !== null ? (cells[hoveredIdx] ?? null) : null;
  const hoveredGeom = hoveredIdx !== null ? (hexGeometries[hoveredIdx] ?? null) : null;
  const hotCellCount = useMemo(() => cells.reduce((sum, c) => sum + (c.hot ? 1 : 0), 0), [cells]);
  const resolvedTotal = Math.max(cells.length, totalCount ?? cells.length);

  // Compute safe HUD tooltip anchor percentages from hovered cell coordinates
  const hudAnchor = useMemo(() => {
    if (!hoveredGeom) return null;
    const xPct = clamp((hoveredGeom.cx / Math.max(1, boxSize.width)) * 100, 6, 94);
    const yPct = clamp((hoveredGeom.cy / Math.max(1, boxSize.height)) * 100, 8, 92);
    const flipX = xPct > 56;
    const flipY = yPct > 62;
    return { xPct, yPct, flipX, flipY };
  }, [boxSize.height, boxSize.width, hoveredGeom]);

  return (
    <div
      data-testid={testId}
      className={cn(
        'relative overflow-hidden rounded-[10px] border border-[#232a31] bg-[#0e1114] px-4 py-3.5 text-[#e9ecee] shadow-[0_1px_2px_rgba(0,0,0,0.3)]',
        className,
      )}
    >
      {/* Top Header: Monospace Category + Mode Switcher Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="font-mono text-[12px] font-medium uppercase tracking-[0.1em] text-[#a7b0b8]"
            data-testid="basalt-hex-title"
          >
            {title}
          </span>
          {statusText ? (
            <span className="hidden items-center gap-1.5 font-mono text-[11px] text-[#7e8993] sm:inline-flex">
              <span
                aria-hidden="true"
                className="inline-block size-1.5 rounded-full"
                style={{
                  backgroundColor: isRefreshing ? BASALT_PALETTE.outlineHot : BASALT_PALETTE.pousse,
                }}
              />
              <span>{statusText}</span>
            </span>
          ) : null}
        </div>

        {modes && modes.length > 0 ? (
          <div
            role="tablist"
            aria-label={`${title} telemetry modes`}
            className="inline-flex flex-wrap items-center gap-1 rounded-[7px] border border-[#232a31] bg-[#151a1f] p-0.5"
          >
            {modes.map((mode) => {
              const isActive = mode.id === activeMode;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => onModeChange?.(mode.id)}
                  className={cn(
                    'studio-press inline-flex h-6 items-center gap-1.5 rounded-[5px] px-2 font-mono text-[11px] transition-colors',
                    isActive
                      ? 'bg-[#232a31] font-medium text-[#e9ecee]'
                      : 'text-[#a7b0b8] hover:text-[#e9ecee]',
                  )}
                >
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      className="inline-block size-1.5 rounded-full"
                      style={{ backgroundColor: BASALT_PALETTE.outlineHot }}
                    />
                  ) : null}
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* 3-Column KPI Legend with Exact Hexagonal Swatches + CountUp Percentages */}
      <div
        className="mt-3 grid grid-cols-3 gap-3"
        data-testid="basalt-hex-legend"
      >
        {tiers.map((spec) => {
          const swatchColor = tierColors[spec.tier];
          const pct =
            typeof spec.percent === 'number' && Number.isFinite(spec.percent)
              ? spec.percent
              : computedTierPercents[spec.tier];
          return (
            <div key={spec.tier} className="flex min-w-0 flex-col gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-[#a7b0b8]">
                <span
                  aria-hidden="true"
                  data-testid={`basalt-hex-swatch-${spec.tier}`}
                  className="inline-block shrink-0"
                  style={{
                    width: 9,
                    height: 10,
                    backgroundColor: swatchColor,
                    clipPath: HEX_SWATCH_CLIP_PATH,
                  }}
                />
                <span className="truncate">{spec.label}</span>
              </span>
              <span className="font-mono text-[17px] font-medium leading-none tracking-[-0.02em] text-[#e9ecee]">
                <CountUpNumber value={pct} decimals={1} suffix="%" />
              </span>
            </div>
          );
        })}
      </div>

      {/* Responsive Honeycomb SVG Field with Delegated Pointer Inspection */}
      <div
        ref={containerRef}
        style={{ height }}
        className={cn(
          'relative mt-3.5 w-full',
          eased &&
            !reducedMotion &&
            'basalt-hex-eased [&_polygon]:transition-[fill,fill-opacity,stroke] [&_polygon]:duration-500 [&_polygon]:ease-out',
        )}
      >
        <svg
          viewBox={`0 0 ${boxSize.width} ${boxSize.height}`}
          width={boxSize.width}
          height={boxSize.height}
          role="img"
          aria-label={`${title} hexagonal telemetry matrix (${cells.length} cells)`}
          onPointerMove={handleSvgPointerMove}
          onMouseOver={handleSvgMouseOver}
          onPointerLeave={handleSvgLeave}
          onMouseLeave={handleSvgLeave}
          onClick={handleSvgClick}
          className={cn(
            'block h-full w-full select-none',
            onSelectCell ? 'cursor-pointer' : 'cursor-crosshair',
          )}
        >
          {hexGeometries.map((geom) => {
            const cell = cells[geom.idx];
            if (!cell) return null;
            const fill = tierColors[cell.tier];
            const opacity = computeHexRecencyOpacity(cell.recency);
            const isHovered = hoveredIdx === geom.idx;
            const stroke = isHovered
              ? BASALT_PALETTE.fg
              : cell.hot
                ? BASALT_PALETTE.outlineHot
                : 'transparent';
            const strokeWidth = isHovered ? 1.5 : cell.hot ? 1.25 : 0;

            return (
              <polygon
                key={cell.id}
                data-hex-idx={geom.idx}
                data-tier={cell.tier}
                data-hot={cell.hot ? 'true' : 'false'}
                points={geom.points}
                fill={fill}
                fillOpacity={opacity.toFixed(2)}
                stroke={stroke}
                strokeWidth={strokeWidth}
              />
            );
          })}
        </svg>

        {/* Floating Obsidian HUD Tooltip */}
        {hoveredCell && hudAnchor ? (
          <div
            role="tooltip"
            data-testid="basalt-hex-hud"
            className="pointer-events-none absolute z-20 w-[236px] rounded-[8px] border border-[#2a333c] bg-[#151a1f]/95 px-3 py-2 text-left text-[#e9ecee] shadow-[0_12px_28px_rgba(0,0,0,0.55)] backdrop-blur-sm"
            style={{
              left: `${hudAnchor.xPct.toFixed(1)}%`,
              top: `${hudAnchor.yPct.toFixed(1)}%`,
              transform: `translate(${hudAnchor.flipX ? 'calc(-100% - 10px)' : '10px'}, ${hudAnchor.flipY ? 'calc(-100% - 10px)' : '10px'})`,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#a7b0b8]">
                <span
                  aria-hidden="true"
                  className="inline-block shrink-0"
                  style={{
                    width: 8,
                    height: 9,
                    backgroundColor: tierColors[hoveredCell.tier],
                    clipPath: HEX_SWATCH_CLIP_PATH,
                  }}
                />
                <span className="truncate">{hoveredCell.category}</span>
              </span>
              {hoveredCell.hot ? (
                <span
                  className="shrink-0 rounded-[4px] border border-[#ff9a62]/45 bg-[#ff9a62]/12 px-1.5 py-0.5 font-mono text-[9.5px] font-medium"
                  style={{ color: BASALT_PALETTE.outlineHot }}
                >
                  Needs action
                </span>
              ) : null}
            </div>

            <p className="mt-1 truncate text-[12px] font-semibold text-[#e9ecee]">
              {hoveredCell.label}
            </p>

            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono text-[11px] tabular-nums">
              <span className="truncate text-[#c2cad0]">{hoveredCell.metric}</span>
              <span className="shrink-0 text-[#7e8993]">
                {Math.round(computeHexRecencyOpacity(hoveredCell.recency) * 100)}% fresh
              </span>
            </div>

            {hoveredCell.detail ? (
              <p className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-[#a7b0b8]">
                {hoveredCell.detail}
              </p>
            ) : null}

            {onSelectCell ? (
              <p
                className="mt-1.5 border-t border-[#232a31] pt-1 font-mono text-[10px]"
                style={{ color: BASALT_PALETTE.outlineHot }}
              >
                Click to inspect
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Footer Key Bar Matching Basalt Obsidian Reference */}
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] leading-tight text-[#7e8993] tabular-nums"
        data-testid="basalt-hex-footer"
      >
        <span>
          {cells.length.toLocaleString('en-US')} of {resolvedTotal.toLocaleString('en-US')}{' '}
          {unitLabel}
        </span>
        <span>
          Bright: recent ·{' '}
          <span style={{ color: BASALT_PALETTE.outlineHot }}>Outline</span>: {outlineLegendLabel}
          {hotCellCount > 0 ? ` (${hotCellCount})` : ''}
        </span>
      </div>
    </div>
  );
}
