import { useId } from 'react';
import { formatNumber, formatPercent, formatUtcDateTime, formatWatchTime } from '@/lib/format';
import type { ShareTotals } from '@/lib/shares';

/** Full digits from here no longer fit the six-column band, so the figure switches to compact notation. */
const COUNT_COMPACT_FROM = 10_000;

const SCALES = [1e12, 1e9, 1e6, 1e3] as const;

const COMPACT = new Intl.NumberFormat('en-GB', {
  notation: 'compact',
  compactDisplay: 'short',
  maximumFractionDigits: 1,
});

const COMPACT_DIGITS = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
  useGrouping: false,
});

/** Suffix for an exact scale (`k`, `m`, `bn`), taken from Intl so the engine's spelling is kept. */
function compactSuffix(scale: number): string {
  return COMPACT.format(scale).replace(/^[\d.,]+/, '');
}

function countFigure(n: number): { shown: string; exact: string } {
  const exact = formatNumber(n);
  const abs = Math.abs(n);
  if (abs < COUNT_COMPACT_FROM) return { shown: exact, exact };
  // Floor to one decimal in the current unit. Rounding would show 99,999 as 100k and 999,999 as 1m.
  const scale = SCALES.find((candidate) => abs >= candidate) ?? 1e3;
  const floored = Math.floor((abs / scale) * 10) / 10;
  const digits = COMPACT_DIGITS.format(floored);
  const shown = `${n < 0 ? '-' : ''}${digits}${compactSuffix(scale)}`;
  return { shown, exact };
}

/** The six headline numbers of a screening as one dark Rain band: large highlight figures on the surface gradient. */
export function ShareStats({
  totals,
  completion,
}: {
  totals: ShareTotals;
  /** Mean completion 0..1 over every viewer-video stat, or null before anyone has one. */
  completion: number | null;
}) {
  const asOf = Date.now();
  const captionId = useId();
  const watch = formatWatchTime(totals.watchedMs);
  const completionText = completion === null ? '—' : formatPercent(completion);
  const tiles: { label: string; shown: string; exact: string }[] = [
    { label: 'Opens', ...countFigure(totals.opens) },
    { label: 'Plays', ...countFigure(totals.plays) },
    { label: 'Watch time', shown: watch, exact: watch },
    { label: 'Avg completion', shown: completionText, exact: completionText },
    { label: 'Viewers', ...countFigure(totals.viewers) },
    { label: 'Forwards', ...countFigure(totals.forwards) },
  ];
  return (
    <div className="grid gap-3">
      <p id={captionId} data-testid="share-stats-as-of" className="text-sm text-foreground">
        Totals since creation, as of{' '}
        <time dateTime={new Date(asOf).toISOString()}>{formatUtcDateTime(asOf)}</time>.
      </p>
      <dl
        aria-describedby={captionId}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-3xl bg-white/15 bg-(image:--gradient-impact) shadow-card sm:grid-cols-3 xl:grid-cols-6"
      >
        {tiles.map(({ label, shown, exact }) => (
          <div
            key={label}
            data-testid={`kpi-${label}`}
            className="flex min-w-0 flex-col justify-between gap-3 bg-purple-dark/60 px-3 py-6 sm:px-4"
          >
            <dt className="text-sm font-medium text-white/80">{label}</dt>
            <dd
              className="block w-full min-w-0 break-words text-2xl font-bold leading-tight tabular-nums text-yellow sm:text-3xl xl:text-2xl"
              title={exact}
              aria-label={exact}
            >
              {shown}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
