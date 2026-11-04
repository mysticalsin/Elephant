import { Film } from 'lucide-react';
import { formatNumber, formatPercent } from '@/lib/format';
import { completionPerVideo, type ShareItem, type ShareViewer } from '@/lib/shares';
import { cn } from '@/lib/cn';

/** Per-video completion: how far the viewers who started each video got, on average. Plain CSS bars. */
export function VideoCompletion({
  items,
  viewers,
}: {
  items: readonly ShareItem[];
  viewers: readonly ShareViewer[];
}) {
  const stats = completionPerVideo(items, viewers);
  return (
    <ul aria-label="Completion by video" className="grid grid-cols-1 gap-4">
      {items.map((item, i) => {
        const stat = stats[i];
        const available = item.status === 'available';
        const percent = Math.round((stat?.average ?? 0) * 100);
        const label = available ? item.title : `${item.title} (no longer available)`;
        return (
          <li key={item.videoId} className="flex items-center gap-4">
            <div
              className={cn(
                'grid aspect-video w-24 shrink-0 place-items-center overflow-hidden rounded-lg bg-(image:--gradient-impact) text-white',
                !available && 'opacity-50 grayscale',
              )}
            >
              {item.posterUrl ? (
                <img
                  src={item.posterUrl}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover"
                />
              ) : (
                <Film className="size-5 opacity-70" aria-hidden="true" />
              )}
            </div>
            <div className={cn('min-w-0 flex-1', !available && 'opacity-70')}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                <p className="shrink-0 text-sm font-medium tabular-nums text-heading">
                  {stat?.average == null ? '—' : formatPercent(stat.average)}
                </p>
              </div>
              <div
                role="meter"
                aria-label={`${label}: average completion`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={stat?.average == null ? 'Not started' : `${percent}%`}
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {available
                  ? stat && stat.started > 0
                    ? `${formatNumber(stat.started)} of ${formatNumber(viewers.length)} ${viewers.length === 1 ? 'viewer' : 'viewers'} started it`
                    : 'Nobody has started it yet'
                  : 'No longer available'}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
