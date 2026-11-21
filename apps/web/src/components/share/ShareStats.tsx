import { useId } from 'react';
import { formatNumber, formatPercent, formatUtcDateTime, formatWatchTime } from '@/lib/format';
import type { ShareTotals } from '@/lib/shares';

/** The six headline numbers of a screening as one dark Mantu band: giant yellow figures on the impact gradient. */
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
  const tiles: [string, string][] = [
    ['Opens', formatNumber(totals.opens)],
    ['Plays', formatNumber(totals.plays)],
    ['Watch time', formatWatchTime(totals.watchedMs)],
    ['Avg completion', completion === null ? '—' : formatPercent(completion)],
    ['Viewers', formatNumber(totals.viewers)],
    ['Forwards', formatNumber(totals.forwards)],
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
        {tiles.map(([label, value]) => (
          <div
            key={label}
            data-testid={`kpi-${label}`}
            className="flex flex-col justify-between gap-3 bg-purple-dark/60 px-5 py-6 sm:px-6"
          >
            <dt className="text-sm font-medium text-white/80">{label}</dt>
            <dd className="text-3xl font-bold leading-none tabular-nums text-yellow sm:text-4xl">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
