import { useId, useMemo, useState } from 'react';
import { cn } from '@/lib/cn';

/** Rain Soul chart palette constants (Averse, Pousse, Eclaircie, Bruine, Ardoise). */
export const RAIN_CHART_PALETTE = {
  averse: '#16232A',
  averseDeep: '#0E171C',
  averseMid: '#233640',
  pousse: '#C7DF4E',
  eclaircie: '#FF9A62',
  bruine: '#E9EEEA',
  ardoise: '#5B6B70',
  hairlineLight: 'rgba(22, 35, 42, 0.12)',
  hairlineDark: 'rgba(233, 238, 234, 0.14)',
  white: '#FFFFFF',
} as const;

const TAU = Math.PI * 2;
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Deterministic seeded PRNG (mulberry32) so radial layouts never shift across renders. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ============================================================================
// 1. RainActivityHeatmap (12-Week Pure-SVG Activity Matrix)
// ============================================================================

export interface RainActivityDay {
  /** ISO calendar date YYYY-MM-DD. */
  date: string;
  count: number;
  detail?: string | undefined;
}

export interface RainActivityHeatmapProps {
  days: readonly RainActivityDay[];
  weeks?: number | undefined;
  endDate?: string | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
  ariaLabel?: string | undefined;
  accent?: 'pousse' | 'eclaircie' | undefined;
  className?: string | undefined;
}

interface HeatmapCell {
  date: string;
  col: number;
  row: number;
  count: number;
  detail?: string | undefined;
}

interface HeatmapMonthMark {
  col: number;
  monthIndex: number;
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseUtcDateMs(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return Date.UTC(2026, 0, 1);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function buildHeatmapGrid(
  days: readonly RainActivityDay[],
  weeks: number,
  endDate?: string,
): { cells: HeatmapCell[]; months: HeatmapMonthMark[]; max: number; total: number } {
  const byDate = new Map<string, RainActivityDay>();
  let latestMs = 0;
  for (const d of days) {
    const key = d.date.slice(0, 10);
    byDate.set(key, d);
    const ms = parseUtcDateMs(key);
    if (ms > latestMs) latestMs = ms;
  }

  const endMs = endDate
    ? parseUtcDateMs(endDate)
    : latestMs > 0
      ? latestMs
      : parseUtcDateMs(new Date().toISOString().slice(0, 10));

  // Align end column to Sunday (row 6) so Monday is row 0
  const endDateObj = new Date(endMs);
  const endDowMon0 = (endDateObj.getUTCDay() + 6) % 7;
  const sundayEndMs = endMs + (6 - endDowMon0) * 86_400_000;
  const totalDays = weeks * 7;
  const startMs = sundayEndMs - (totalDays - 1) * 86_400_000;

  const cells: HeatmapCell[] = [];
  const months: HeatmapMonthMark[] = [];
  let max = 0;
  let total = 0;
  let prevMonth = -1;

  for (let idx = 0; idx < totalDays; idx += 1) {
    const dayMs = startMs + idx * 86_400_000;
    const col = Math.floor(idx / 7);
    const row = idx % 7;
    const key = toUtcDateKey(dayMs);
    const entry = byDate.get(key);
    const count = Math.max(0, entry?.count ?? 0);
    if (count > max) max = count;
    total += count;

    if (row === 0) {
      const mo = new Date(dayMs).getUTCMonth();
      if (mo !== prevMonth) {
        months.push({ col, monthIndex: mo });
        prevMonth = mo;
      }
    }

    cells.push({
      date: key,
      col,
      row,
      count,
      detail: entry?.detail,
    });
  }

  return { cells, months, max: Math.max(1, max), total };
}

/**
 * 12-week Rain Soul SVG activity matrix: weeks across, weekdays (Mon to Sun) down,
 * with intensity-scaled tiles, dot accents, and interactive hover inspection.
 */
export function RainActivityHeatmap({
  days,
  weeks = 12,
  endDate,
  title = '12-Week Execution Rhythm',
  subtitle,
  ariaLabel = '12-week activity heatmap',
  accent = 'pousse',
  className,
}: RainActivityHeatmapProps) {
  const safeWeeks = clamp(Math.round(weeks), 4, 26);
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);
  const grid = useMemo(
    () => buildHeatmapGrid(days, safeWeeks, endDate),
    [days, safeWeeks, endDate],
  );

  const pitch = 22;
  const leftPad = 26;
  const topPad = 8;
  const bottomPad = 24;
  const width = leftPad + safeWeeks * pitch + 8;
  const height = topPad + 7 * pitch + bottomPad;

  const activeFill =
    accent === 'eclaircie' ? RAIN_CHART_PALETTE.eclaircie : RAIN_CHART_PALETTE.pousse;

  const cellOpacity = (count: number): number => {
    if (count <= 0) return 0.14;
    const ratio = count / grid.max;
    return round1(0.32 + ratio * 0.68);
  };

  return (
    <div
      className={cn(
        'rounded-2xl border border-[#CCD5D0] bg-[#16232A] p-4 text-[#E9EEEA] dark:border-[#2A3E48]',
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#FFFFFF]">{title}</h3>
          <p className="font-mono text-[11px] text-[#A8B7BC]">
            {subtitle ?? `${grid.total.toLocaleString('en-US')} total touches across ${safeWeeks} weeks`}
          </p>
        </div>
        <div className="min-h-[20px] font-mono text-[11px] text-[#C7DF4E]">
          {hovered ? (
            <span>
              {hovered.date} · {hovered.count}{' '}
              {hovered.detail ?? (hovered.count === 1 ? 'event' : 'events')}
            </span>
          ) : (
            <span className="text-[#A8B7BC]">Hover any day to inspect</span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label={ariaLabel}
      >
        {/* Weekday initials on the left rail */}
        {(
          [
            { row: 0, label: 'M' },
            { row: 2, label: 'W' },
            { row: 4, label: 'F' },
            { row: 6, label: 'S' },
          ] as const
        ).map((dayLabel) => (
          <text
            key={dayLabel.row}
            x={leftPad - 8}
            y={topPad + dayLabel.row * pitch + pitch * 0.68}
            textAnchor="end"
            fill="#8FA3AA"
            fontSize="9"
            fontFamily="ui-monospace, monospace"
          >
            {dayLabel.label}
          </text>
        ))}

        {/* Activity matrix cells */}
        {grid.cells.map((cell) => {
          const x = leftPad + cell.col * pitch;
          const y = topPad + cell.row * pitch;
          const isHovered = hovered?.date === cell.date;
          const frac = cell.count / grid.max;
          return (
            <g
              key={cell.date}
              onMouseEnter={() => setHovered(cell)}
              onMouseLeave={() => setHovered((curr) => (curr?.date === cell.date ? null : curr))}
              className="cursor-pointer"
            >
              <rect
                x={x + 2}
                y={y + 2}
                width={pitch - 4}
                height={pitch - 4}
                rx={5}
                fill={cell.count > 0 ? activeFill : RAIN_CHART_PALETTE.bruine}
                fillOpacity={cellOpacity(cell.count)}
                stroke={isHovered ? RAIN_CHART_PALETTE.white : 'transparent'}
                strokeWidth={isHovered ? 1.4 : 0}
              />
              {cell.count > 0 ? (
                <circle
                  cx={x + pitch / 2}
                  cy={y + pitch / 2}
                  r={round1(2.2 + frac * 3.1)}
                  fill={activeFill}
                  fillOpacity={0.95}
                />
              ) : null}
              <title>
                {cell.date}: {cell.count} {cell.detail ?? 'events'}
              </title>
            </g>
          );
        })}

        {/* Month markers along the bottom axis */}
        {grid.months.map((m) => (
          <text
            key={`${m.col}-${m.monthIndex}`}
            x={leftPad + m.col * pitch + 2}
            y={height - 6}
            fill="#A8B7BC"
            fontSize="9.5"
            fontWeight="600"
            fontFamily="ui-monospace, monospace"
          >
            {SHORT_MONTHS[m.monthIndex] ?? ''}
          </text>
        ))}
      </svg>

      {/* Intensity scale footer */}
      <div className="mt-2 flex items-center justify-end gap-1.5 font-mono text-[10px] text-[#A8B7BC]">
        <span>Less</span>
        {[0, 0.25, 0.55, 0.8, 1].map((lvl, idx) => (
          <span
            key={idx}
            className="inline-block size-2.5 rounded-[3px]"
            style={{
              backgroundColor: lvl === 0 ? RAIN_CHART_PALETTE.bruine : activeFill,
              opacity: lvl === 0 ? 0.16 : 0.32 + lvl * 0.68,
            }}
            aria-hidden="true"
          />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

// ============================================================================
// 2. RainFunnelChart (Stage Conversion SVG Bars + Drop-Off %)
// ============================================================================

export interface RainFunnelStage {
  key: string;
  label: string;
  count: number;
  valueLabel?: string | undefined;
}

export interface RainFunnelChartProps {
  stages: readonly RainFunnelStage[];
  title?: string | undefined;
  subtitle?: string | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

const FUNNEL_STAGE_FILLS = [
  '#16232A',
  '#223540',
  '#354E5A',
  '#5B6B70',
  '#C7DF4E',
  '#FF9A62',
] as const;

const FUNNEL_STAGE_TEXT = [
  '#FFFFFF',
  '#FFFFFF',
  '#FFFFFF',
  '#FFFFFF',
  '#16232A',
  '#16232A',
] as const;

/**
 * Pure-SVG conversion funnel with proportional stage bars, smooth Bezier neck connectors,
 * step-to-step conversion %, and explicit drop-off % badges.
 */
export function RainFunnelChart({
  stages,
  title = 'Pipeline Conversion Funnel',
  subtitle,
  ariaLabel = 'Stage conversion funnel chart',
  className,
}: RainFunnelChartProps) {
  const uid = useId().replace(/:/g, '');
  const barAreaWidth = 420;
  const metricColWidth = 148;
  const totalWidth = barAreaWidth + metricColWidth;
  const barHeight = 42;
  const gap = 30;
  const topPad = 8;

  const layout = useMemo(() => {
    if (stages.length === 0) return [];
    const peak = Math.max(1, ...stages.map((s) => Math.max(0, s.count)));
    return stages.map((stage, idx) => {
      const count = Math.max(0, stage.count);
      const frac = Math.max(0.18, count / peak);
      const w = round1(frac * (barAreaWidth - 24));
      const x = round1((barAreaWidth - w) / 2);
      const y = topPad + idx * (barHeight + gap);
      const prevCount = idx > 0 ? Math.max(0, stages[idx - 1]?.count ?? 0) : count;
      const stepConvPct =
        idx === 0 ? 100 : prevCount > 0 ? Math.round((count / prevCount) * 100) : 0;
      const dropOffPct = idx === 0 ? 0 : Math.max(0, 100 - stepConvPct);
      const fill = FUNNEL_STAGE_FILLS[idx % FUNNEL_STAGE_FILLS.length] ?? '#16232A';
      const textFill = FUNNEL_STAGE_TEXT[idx % FUNNEL_STAGE_TEXT.length] ?? '#FFFFFF';
      return {
        ...stage,
        count,
        x,
        y,
        w,
        h: barHeight,
        stepConvPct,
        dropOffPct,
        fill,
        textFill,
      };
    });
  }, [stages]);

  const totalHeight =
    layout.length > 0 ? topPad + layout.length * barHeight + (layout.length - 1) * gap + 10 : 120;

  const firstCount = layout[0]?.count ?? 0;
  const lastCount = layout[layout.length - 1]?.count ?? 0;
  const overallConversion =
    firstCount > 0 ? Math.round((lastCount / firstCount) * 100) : 0;

  return (
    <div
      className={cn(
        'rounded-2xl border border-[#CCD5D0] bg-[#FFFFFF] p-4 text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]',
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#16232A] dark:text-[#FFFFFF]">
            {title}
          </h3>
          {subtitle ? (
            <p className="font-mono text-[11px] text-[#5B6B70] dark:text-[#A8B7BC]">{subtitle}</p>
          ) : null}
        </div>
        <span className="rounded-full bg-[#C7DF4E] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#16232A]">
          {overallConversion}% End-to-End
        </span>
      </div>

      {layout.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#CCD5D0] py-8 text-center font-mono text-xs text-[#5B6B70]">
          No funnel stages available yet.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${totalWidth} ${totalHeight}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            {layout.slice(0, -1).map((bar, idx) => {
              const next = layout[idx + 1]!;
              return (
                <linearGradient
                  key={`grad-${bar.key}`}
                  id={`rain-fn-${uid}-${idx}`}
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={bar.fill} stopOpacity="0.45" />
                  <stop offset="100%" stopColor={next.fill} stopOpacity="0.18" />
                </linearGradient>
              );
            })}
          </defs>

          {/* Smooth Bezier conversion necks + drop-off annotation */}
          {layout.slice(0, -1).map((bar, idx) => {
            const next = layout[idx + 1]!;
            const y1 = bar.y + bar.h;
            const y2 = next.y;
            const midY = (y1 + y2) / 2;
            const path = [
              `M${bar.x + 8} ${y1}`,
              `C${bar.x + 8} ${midY} ${next.x + 6} ${midY} ${next.x + 6} ${y2}`,
              `L${next.x + next.w - 6} ${y2}`,
              `C${next.x + next.w - 6} ${midY} ${bar.x + bar.w - 8} ${midY} ${bar.x + bar.w - 8} ${y1}`,
              'Z',
            ].join(' ');
            const neckCenterY = round1((y1 + y2) / 2 + 4);
            return (
              <g key={`neck-${bar.key}`}>
                <path d={path} fill={`url(#rain-fn-${uid}-${idx})`} />
                <line
                  x1={barAreaWidth + 8}
                  y1={neckCenterY - 4}
                  x2={barAreaWidth + 18}
                  y2={neckCenterY - 4}
                  stroke="#5B6B70"
                  strokeOpacity="0.45"
                  strokeDasharray="2 2"
                />
                <text
                  x={barAreaWidth + 24}
                  y={neckCenterY}
                  fill={next.dropOffPct >= 45 ? RAIN_CHART_PALETTE.eclaircie : '#5B6B70'}
                  fontSize="10.5"
                  fontWeight="700"
                  fontFamily="ui-monospace, monospace"
                >
                  {next.stepConvPct}% pass · -{next.dropOffPct}% drop
                </text>
              </g>
            );
          })}

          {/* Stage bars */}
          {layout.map((bar) => (
            <g key={bar.key}>
              <rect
                x={bar.x}
                y={bar.y}
                width={bar.w}
                height={bar.h}
                rx={10}
                fill={bar.fill}
              />
              <text
                x={barAreaWidth / 2}
                y={bar.y + bar.h / 2 + 4}
                textAnchor="middle"
                fill={bar.textFill}
                fontSize="12"
                fontWeight="700"
                fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
              >
                {bar.label}{' '}
                <tspan fontFamily="ui-monospace, monospace" fontWeight="700">
                  {bar.count.toLocaleString('en-US')}
                </tspan>
              </text>
              <text
                x={barAreaWidth + 10}
                y={bar.y + bar.h / 2 + 4}
                fill="#5B6B70"
                fontSize="10.5"
                fontWeight="600"
                fontFamily="ui-monospace, monospace"
              >
                {bar.valueLabel ?? `${bar.count.toLocaleString('en-US')} accts`}
              </text>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

// ============================================================================
// 3. RainScoreConstellation (Deterministic Radial Account Score Plot)
// ============================================================================

export interface RainConstellationAccount {
  id: string;
  name: string;
  /** Fit or intent score 0..100 (100 sits closest to center core). */
  score: number;
  sector?: string | undefined;
  detail?: string | undefined;
  highlight?: boolean | undefined;
}

export interface RainScoreConstellationProps {
  accounts: readonly RainConstellationAccount[];
  threshold?: number | undefined;
  rings?: readonly number[] | undefined;
  seed?: number | undefined;
  selectedId?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
  centerLabel?: string | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

interface PlacedAccountDot {
  account: RainConstellationAccount;
  x: number;
  y: number;
  r: number;
  inZone: boolean;
  sectorIdx: number;
}

const CONSTELLATION_W = 640;
const CONSTELLATION_H = 440;
const CONSTELLATION_CX = 320;
const CONSTELLATION_CY = 220;
const CONSTELLATION_R = 154;
const CONSTELLATION_INNER = 34;

function scoreToRelativeRadius(score: number): number {
  const clamped = clamp(score, 0, 100);
  return Math.sqrt(clamp((100 - clamped) / 80, 0, 1));
}

function relToPxRadius(rel: number): number {
  return CONSTELLATION_INNER + rel * (CONSTELLATION_R - CONSTELLATION_INNER - 6);
}

/**
 * Deterministic radial dot constellation plotting account scores by sector:
 * highest-scoring accounts orbit closest to the Rain core in Pousse (#C7DF4E),
 * mid-tier watch accounts in Eclaircie (#FF9A62), and lower scores toward the rim.
 */
export function RainScoreConstellation({
  accounts,
  threshold = 75,
  rings = [90, 75, 55],
  seed = 42,
  selectedId = null,
  onSelect,
  title = 'Account Fit Constellation',
  subtitle,
  centerLabel = 'ICP Core',
  ariaLabel = 'Radial account score constellation',
  className,
}: RainScoreConstellationProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const geometry = useMemo(() => {
    const sectorSet = new Set<string>();
    for (const acc of accounts) {
      sectorSet.add((acc.sector ?? 'Enterprise').trim() || 'Enterprise');
    }
    const sectors = sectorSet.size > 0 ? [...sectorSet] : ['Enterprise'];
    const sectorIndexMap = new Map(sectors.map((s, idx) => [s, idx]));
    const nSec = sectors.length;
    const span = TAU / nSec;
    const startAngle = -Math.PI / 2 - span / 2;

    // Group accounts into concentric radial bands per sector so dots never collide
    const pitch = 11;
    const bandCount = Math.max(4, Math.floor((CONSTELLATION_R - CONSTELLATION_INNER - 6) / pitch) + 1);
    const zonePx = relToPxRadius(scoreToRelativeRadius(threshold));
    const zoneBand = clamp(Math.floor((zonePx - CONSTELLATION_INNER) / pitch), 0, bandCount - 2);
    const outBandMin = Math.min(bandCount - 1, zoneBand + 1);

    const ordered = [...accounts].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const buckets = new Map<string, RainConstellationAccount[]>();

    for (const acc of ordered) {
      const secName = (acc.sector ?? 'Enterprise').trim() || 'Enterprise';
      const sIdx = sectorIndexMap.get(secName) ?? 0;
      const inZone = acc.score >= threshold;
      const rawPx = relToPxRadius(scoreToRelativeRadius(acc.score));
      let band = clamp(Math.round((rawPx - CONSTELLATION_INNER) / pitch), 0, bandCount - 1);
      if (inZone) band = Math.min(band, zoneBand);
      else band = Math.max(band, outBandMin);

      const key = `${sIdx}:${band}`;
      const list = buckets.get(key) ?? [];
      list.push(acc);
      buckets.set(key, list);
    }

    const placed: PlacedAccountDot[] = [];
    for (const [key, members] of buckets) {
      const [sRaw, bRaw] = key.split(':');
      const sIdx = Number(sRaw);
      const band = Number(bRaw);
      const radiusPx = CONSTELLATION_INNER + band * pitch;
      const arc = span * 0.84;
      const a0 = startAngle + sIdx * span + span * 0.08;
      const step = arc / Math.max(1, members.length);
      const rand = mulberry32(
        seed ^ Math.imul(sIdx + 1, 0x9e3779b1) ^ Math.imul(band + 1, 0x85ebca6b),
      );

      members.forEach((acc, memberIdx) => {
        const jitter = (rand() - 0.5) * Math.min(step * 0.42, 0.12);
        const angle = a0 + (memberIdx + 0.5) * step + jitter;
        const rDot = round1(
          clamp(5.4 - ((radiusPx - CONSTELLATION_INNER) / (CONSTELLATION_R - CONSTELLATION_INNER)) * 2.2, 3, 5.6),
        );
        placed.push({
          account: acc,
          x: round1(CONSTELLATION_CX + radiusPx * Math.cos(angle)),
          y: round1(CONSTELLATION_CY + radiusPx * Math.sin(angle)),
          r: rDot,
          inZone: acc.score >= threshold,
          sectorIdx: sIdx,
        });
      });
    }

    const sectorLabels = sectors.map((label, idx) => {
      const midAngle = startAngle + idx * span + span / 2;
      const cos = Math.cos(midAngle);
      const sin = Math.sin(midAngle);
      return {
        label,
        x: round1(CONSTELLATION_CX + (CONSTELLATION_R + 18) * cos),
        y: round1(CONSTELLATION_CY + (CONSTELLATION_R + 18) * sin + (sin > 0.7 ? 10 : sin < -0.7 ? -2 : 4)),
        anchor: (cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle') as 'start' | 'middle' | 'end',
        dividerAngle: startAngle + idx * span,
      };
    });

    const ringRadii = rings.map((scoreVal) => ({
      score: scoreVal,
      radius: round1(relToPxRadius(scoreToRelativeRadius(scoreVal))),
    }));

    const inZoneCount = placed.filter((p) => p.inZone).length;

    return { placed, sectorLabels, ringRadii, inZoneCount };
  }, [accounts, threshold, rings, seed]);

  const activeDot = useMemo(() => {
    if (hoveredId) {
      const found = geometry.placed.find((p) => p.account.id === hoveredId);
      if (found) return found;
    }
    if (selectedId) {
      const found = geometry.placed.find((p) => p.account.id === selectedId);
      if (found) return found;
    }
    return null;
  }, [geometry.placed, hoveredId, selectedId]);

  const highlightedDots = useMemo(
    () =>
      geometry.placed
        .filter((p) => p.account.highlight)
        .slice(0, 4),
    [geometry.placed],
  );

  return (
    <div
      className={cn(
        'rounded-2xl border border-[#CCD5D0] bg-[#16232A] p-4 text-[#E9EEEA] dark:border-[#2A3E48]',
        className,
      )}
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#FFFFFF]">{title}</h3>
          <p className="font-mono text-[11px] text-[#A8B7BC]">
            {subtitle ??
              `${geometry.inZoneCount} of ${accounts.length} accounts in target zone (>= ${threshold})`}
          </p>
        </div>
        <div className="min-h-[20px] font-mono text-[11px]">
          {activeDot ? (
            <span className="text-[#C7DF4E]">
              {activeDot.account.name} · {Math.round(activeDot.account.score)}/100
              {activeDot.account.sector ? ` · ${activeDot.account.sector}` : ''}
            </span>
          ) : (
            <span className="text-[#A8B7BC]">Select a dot to inspect account</span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${CONSTELLATION_W} ${CONSTELLATION_H}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label={ariaLabel}
      >
        {/* Outer rim + sector dividers */}
        <circle
          cx={CONSTELLATION_CX}
          cy={CONSTELLATION_CY}
          r={CONSTELLATION_R}
          fill={RAIN_CHART_PALETTE.averseDeep}
          stroke={RAIN_CHART_PALETTE.hairlineDark}
          strokeWidth="1"
        />

        {geometry.sectorLabels.length > 1
          ? geometry.sectorLabels.map((sec) => (
              <line
                key={`div-${sec.label}`}
                x1={CONSTELLATION_CX + CONSTELLATION_INNER * Math.cos(sec.dividerAngle)}
                y1={CONSTELLATION_CY + CONSTELLATION_INNER * Math.sin(sec.dividerAngle)}
                x2={CONSTELLATION_CX + CONSTELLATION_R * Math.cos(sec.dividerAngle)}
                y2={CONSTELLATION_CY + CONSTELLATION_R * Math.sin(sec.dividerAngle)}
                stroke={RAIN_CHART_PALETTE.hairlineDark}
                strokeWidth="1"
              />
            ))
          : null}

        {/* Concentric threshold rings */}
        {geometry.ringRadii.map((ring) => {
          const isThreshold = ring.score === threshold;
          return (
            <g key={`ring-${ring.score}`}>
              <circle
                cx={CONSTELLATION_CX}
                cy={CONSTELLATION_CY}
                r={ring.radius}
                fill="none"
                stroke={isThreshold ? RAIN_CHART_PALETTE.pousse : RAIN_CHART_PALETTE.hairlineDark}
                strokeOpacity={isThreshold ? 0.55 : 0.9}
                strokeWidth={isThreshold ? 1.3 : 1}
                strokeDasharray={isThreshold ? '4 4' : undefined}
              />
              <text
                x={CONSTELLATION_CX + 4}
                y={CONSTELLATION_CY - ring.radius + 11}
                fill={isThreshold ? RAIN_CHART_PALETTE.pousse : '#7D929A'}
                fontSize="8.5"
                fontWeight="600"
                fontFamily="ui-monospace, monospace"
              >
                {ring.score}
              </text>
            </g>
          );
        })}

        {/* Core badge */}
        <circle
          cx={CONSTELLATION_CX}
          cy={CONSTELLATION_CY}
          r={CONSTELLATION_INNER - 4}
          fill={RAIN_CHART_PALETTE.averse}
          stroke={RAIN_CHART_PALETTE.pousse}
          strokeWidth="1.4"
        />
        <text
          x={CONSTELLATION_CX}
          y={CONSTELLATION_CY + 3}
          textAnchor="middle"
          fill={RAIN_CHART_PALETTE.pousse}
          fontSize="9"
          fontWeight="700"
          fontFamily="ui-monospace, monospace"
        >
          {centerLabel}
        </text>

        {/* Sector labels */}
        {geometry.sectorLabels.map((sec) => (
          <text
            key={`lbl-${sec.label}`}
            x={sec.x}
            y={sec.y}
            textAnchor={sec.anchor}
            fill="#A8B7BC"
            fontSize="10"
            fontWeight="600"
            fontFamily="ui-monospace, monospace"
          >
            {sec.label}
          </text>
        ))}

        {/* Account dots */}
        {geometry.placed.map((dot) => {
          const isSelected = selectedId === dot.account.id;
          const isHovered = hoveredId === dot.account.id;
          const fill = dot.inZone
            ? RAIN_CHART_PALETTE.pousse
            : dot.account.score >= threshold - 18
              ? RAIN_CHART_PALETTE.eclaircie
              : RAIN_CHART_PALETTE.ardoise;
          const opacity = dot.inZone
            ? round1(0.68 + ((dot.account.score - threshold) / Math.max(1, 100 - threshold)) * 0.32)
            : 0.78;
          return (
            <g
              key={dot.account.id}
              role="button"
              tabIndex={0}
              aria-label={`${dot.account.name}, score ${Math.round(dot.account.score)}`}
              onClick={() => onSelect?.(dot.account.id)}
              onMouseEnter={() => setHoveredId(dot.account.id)}
              onMouseLeave={() => setHoveredId((curr) => (curr === dot.account.id ? null : curr))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect?.(dot.account.id);
                }
              }}
              className="cursor-pointer outline-none"
            >
              {isSelected || isHovered ? (
                <circle
                  cx={dot.x}
                  cy={dot.y}
                  r={dot.r + 4}
                  fill="none"
                  stroke={RAIN_CHART_PALETTE.white}
                  strokeWidth="1.5"
                />
              ) : null}
              <circle
                cx={dot.x}
                cy={dot.y}
                r={isSelected || isHovered ? dot.r + 1.2 : dot.r}
                fill={fill}
                fillOpacity={opacity}
              />
              <title>
                {dot.account.name} ({Math.round(dot.account.score)}/100)
              </title>
            </g>
          );
        })}

        {/* Highlighted top-account labels */}
        {highlightedDots.map((dot) => {
          const offsetRight = dot.x >= CONSTELLATION_CX;
          const tx = offsetRight ? dot.x + 8 : dot.x - 8;
          const shortName =
            dot.account.name.length > 16
              ? `${dot.account.name.slice(0, 15)}...`
              : dot.account.name;
          return (
            <text
              key={`hl-${dot.account.id}-${hashString(dot.account.id)}`}
              x={tx}
              y={dot.y + 3}
              textAnchor={offsetRight ? 'start' : 'end'}
              fill={RAIN_CHART_PALETTE.bruine}
              fontSize="9.5"
              fontWeight="600"
              fontFamily="ui-monospace, monospace"
              className="pointer-events-none"
            >
              {shortName} {Math.round(dot.account.score)}
            </text>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 font-mono text-[10px] text-[#A8B7BC]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block size-2 rounded-full"
              style={{ backgroundColor: RAIN_CHART_PALETTE.pousse }}
              aria-hidden="true"
            />
            <span>Target (&gt;= {threshold})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block size-2 rounded-full"
              style={{ backgroundColor: RAIN_CHART_PALETTE.eclaircie }}
              aria-hidden="true"
            />
            <span>Warming</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block size-2 rounded-full"
              style={{ backgroundColor: RAIN_CHART_PALETTE.ardoise }}
              aria-hidden="true"
            />
            <span>Nurture</span>
          </span>
        </div>
        <span>Deterministic radial layout</span>
      </div>
    </div>
  );
}
