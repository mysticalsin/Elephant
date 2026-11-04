import { Check, Play, VideoOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import type { ReelItem, Watched } from '@/lib/viewer';

export interface PlaylistProps {
  title: string;
  items: readonly ReelItem[];
  currentId: string | null;
  /** What this browser tab has watched, by video id. */
  watched: Readonly<Record<string, Watched>>;
  onSelect: (videoId: string) => void;
}

/**
 * The screening's videos in the sender's order: poster, title, length and how far this tab got. A video that is no
 * longer available stays in its place, greyed and not selectable, and playback skips it.
 */
export function Playlist({ title, items, currentId, watched, onSelect }: PlaylistProps) {
  return (
    <section aria-labelledby="playlist-title" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="playlist-title" className="min-w-0 truncate text-lg font-medium text-white">
          {title}
        </h2>
        <span className="shrink-0 text-sm tabular-nums text-white/75">
          {items.length} {items.length === 1 ? 'video' : 'videos'}
        </span>
      </div>
      <ol className="grid gap-2">
        {items.map((item, index) => {
          const current = item.videoId === currentId;
          const progress = watched[item.videoId];
          return (
            <li key={item.videoId}>
              <button
                type="button"
                disabled={!item.available}
                aria-current={current ? 'true' : undefined}
                onClick={() => onSelect(item.videoId)}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-2xl border p-2 text-left transition-colors duration-150 ease-out motion-reduce:transition-none',
                  current
                    ? 'border-yellow/60 bg-white/10'
                    : 'border-white/10 bg-white/5 hover:border-white/30 hover:bg-white/10',
                  !item.available && 'cursor-not-allowed hover:border-white/10 hover:bg-white/5',
                )}
              >
                <span className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-xl bg-[#0c090e] sm:w-32">
                  {item.available && item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      onContextMenu={(e) => e.preventDefault()}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span className="grid size-full place-items-center text-white/60">
                      {item.available ? (
                        <Play className="size-6" aria-hidden="true" />
                      ) : (
                        <VideoOff className="size-6" aria-hidden="true" />
                      )}
                    </span>
                  )}
                  {item.available && item.durationMs !== null ? (
                    <span className="absolute bottom-1 right-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">
                      {formatDuration(item.durationMs / 1000)}
                    </span>
                  ) : null}
                  {item.available && progress && progress.ratio > 0 && !progress.done ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-1 bg-white/25"
                    >
                      <span
                        className="block h-full bg-yellow"
                        style={{ width: `${Math.round(progress.ratio * 100)}%` }}
                      />
                    </span>
                  ) : null}
                </span>
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="text-xs font-medium tabular-nums text-white/70">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span
                    className={cn(
                      'line-clamp-2 text-sm font-medium leading-snug',
                      item.available ? 'text-white' : 'text-white/70',
                    )}
                  >
                    {item.title}
                  </span>
                  {!item.available ? (
                    <span className="text-xs text-white/70">No longer available</span>
                  ) : current ? (
                    <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-yellow px-2.5 py-0.5 text-xs font-medium text-ink">
                      Now playing
                    </span>
                  ) : progress?.done ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-white/75">
                      <Check className="size-3.5 text-yellow" aria-hidden="true" /> Watched
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
