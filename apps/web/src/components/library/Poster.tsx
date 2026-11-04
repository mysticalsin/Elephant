import { Film } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';

export interface PosterProps {
  src: string | null;
  title: string;
  durationMs?: number | null;
  /** Fetch straight away (the hero) instead of when scrolled near. */
  eager?: boolean;
  className?: string;
}

/** A 16:9 poster with the duration badge; a branded placeholder when the video has no poster. */
export function Poster({ src, title, durationMs, eager = false, className }: PosterProps) {
  return (
    <div
      className={cn(
        'relative aspect-video overflow-hidden bg-(image:--gradient-impact) text-white',
        className,
      )}
    >
      {src ? (
        <img
          src={src}
          alt={`Poster for ${title}`}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className="size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.03] motion-reduce:transition-none"
        />
      ) : (
        <span className="grid size-full place-items-center">
          <Film className="size-8 opacity-60" aria-hidden="true" />
        </span>
      )}
      {durationMs ? (
        <span className="absolute bottom-2 right-2 rounded-full bg-black/80 px-2.5 py-0.5 text-xs font-medium tabular-nums text-white">
          <span className="sr-only">Duration </span>
          {formatDuration(durationMs / 1000)}
        </span>
      ) : null}
    </div>
  );
}
