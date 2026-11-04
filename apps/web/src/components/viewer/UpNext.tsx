import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useCountdown } from '@/lib/countdown';
import type { ReelItem } from '@/lib/viewer';

export const UP_NEXT_SECONDS = 5;

export interface UpNextProps {
  next: ReelItem;
  onPlay: () => void;
  onCancel: () => void;
}

/**
 * Shown over the player when a video ends and another follows: counts down from five, then plays it. Screen
 * readers are told once (not every second); Cancel stops the advance and leaves the viewer where they are.
 */
export function UpNext({ next, onPlay, onCancel }: UpNextProps) {
  const { remaining } = useCountdown(UP_NEXT_SECONDS);
  const fired = useRef(false);
  useEffect(() => {
    if (remaining > 0 || fired.current) return;
    fired.current = true;
    onPlay();
  }, [remaining, onPlay]);

  return (
    <div
      data-testid="up-next"
      className="absolute inset-x-3 top-3 z-30 grid gap-3 rounded-2xl border border-white/15 bg-[#17121a]/90 p-4 shadow-pop backdrop-blur-xl sm:inset-x-auto sm:right-4 sm:top-4 sm:w-80"
    >
      <p className="sr-only" role="status">
        Up next: {next.title}. It plays in {UP_NEXT_SECONDS} seconds.
      </p>
      <div className="flex items-center gap-3" aria-hidden="true">
        {next.posterUrl ? (
          <img
            src={next.posterUrl}
            alt=""
            draggable={false}
            className="hidden aspect-video w-24 rounded-lg object-cover sm:block"
          />
        ) : null}
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-widest text-yellow">
            Up next in <span className="tabular-nums">{Math.max(remaining, 0)}</span>
          </p>
          <p className="line-clamp-2 text-sm font-medium text-white">{next.title}</p>
        </div>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
        <div
          className="h-full rounded-full bg-yellow transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
          style={{ width: `${(Math.max(remaining, 0) / UP_NEXT_SECONDS) * 100}%` }}
        />
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onPlay} className="flex-1">
          Play now
        </Button>
        <Button size="sm" variant="secondary" onClick={onCancel} className="flex-1">
          Cancel
        </Button>
      </div>
    </div>
  );
}
