import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { PhysicsScrollRail } from '@/components/ui/motion-primitives';
import { Skeleton } from '@/components/ui/skeleton';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import type { VideoCard as VideoCardData } from '@/lib/library';
import { prefersReducedMotion } from '@/lib/motion';
import { VideoCard, VideoCardSkeleton } from './VideoCard';

export interface RailProps {
  title: string;
  /** Optional item count displayed in the section header pill. */
  count?: number;
  /** "View all" destination. */
  href?: string;
  children: ReactNode;
  className?: string;
}

/**
 * A titled, horizontally scrolling row powered by PhysicsScrollRail:
 *   - Pointer drag & flick release hands velocity to a soft weighted spring (Rule 9)
 *   - Pulling past left/right edge applies hyperbolic rubber-band overscroll resistance (Rule 10)
 *   - Keyboard Tab / ArrowLeft / ArrowRight & warm-up arrow tooltips (Rule 8)
 * Children are `<li>` elements.
 */
export function Rail({ title, count, href, children, className }: RailProps) {
  const headingId = useId();
  const scroller = useRef<HTMLDivElement>(null);

  const scrollBy = (direction: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({
      left: direction * el.clientWidth * 0.85,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const links = [...e.currentTarget.querySelectorAll<HTMLElement>('article > a')];
    const at = links.findIndex((l) => l === document.activeElement);
    if (at === -1) return;
    const next = links[at + (e.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  return (
    <section aria-labelledby={headingId} className={cn('min-w-0', className)}>
      <div className="mb-3 flex items-center justify-between gap-4 border-b border-border pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2
            id={headingId}
            className="truncate text-[14px] font-semibold tracking-[-0.01em] text-heading"
          >
            {title}
          </h2>
          {typeof count === 'number' ? (
            <span className="inline-flex h-5 items-center rounded-[5px] border border-border bg-surface-subtle px-1.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
              {count}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {href ? (
            <Link
              to={href}
              className="studio-press mr-1 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-xs font-medium text-muted-foreground no-underline transition-colors hover:bg-surface-subtle hover:text-heading"
            >
              <span>View all</span>
              <span className="sr-only"> {title}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          ) : null}
          <StudioTooltip content={`Scroll ${title} left`}>
            <button
              type="button"
              className="studio-press hidden size-7 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex"
              aria-label={`Scroll ${title} left`}
              onClick={() => scrollBy(-1)}
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </button>
          </StudioTooltip>
          <StudioTooltip content={`Scroll ${title} right`}>
            <button
              type="button"
              className="studio-press hidden size-7 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex"
              aria-label={`Scroll ${title} right`}
              onClick={() => scrollBy(1)}
            >
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      <PhysicsScrollRail
        scrollerRef={scroller}
        className="-mx-4 sm:-mx-6 lg:-mx-10"
        listClassName="px-4 pb-4 pt-1 sm:px-6 lg:px-10"
      >
        <ul
          onKeyDown={onKeyDown}
          className="flex snap-x snap-mandatory gap-3.5 [&>li]:w-[17rem] [&>li]:shrink-0 [&>li]:snap-start sm:[&>li]:w-[18.5rem]"
        >
          {children}
        </ul>
      </PhysicsScrollRail>
    </section>
  );
}

/** A rail of video cards. */
export function VideoRail({
  title,
  videos,
  href,
}: {
  title: string;
  videos: readonly VideoCardData[];
  href?: string;
}) {
  return (
    <Rail title={title} count={videos.length} {...(href ? { href } : {})}>
      {videos.map((video) => (
        <li key={video.id} className="flex">
          <VideoCard video={video} className="w-full" />
        </li>
      ))}
    </Rail>
  );
}

/** Placeholder while a rail loads; announces itself once. */
export function RailSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="min-w-0">
      <span className="sr-only">Loading {label}</span>
      <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
        <Skeleton className="h-5 w-32" />
        <div className="hidden gap-1.5 sm:flex">
          <Skeleton className="size-7 rounded-[6px]" />
          <Skeleton className="size-7 rounded-[6px]" />
        </div>
      </div>
      <div className="flex gap-3.5 overflow-hidden pb-4 pt-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <VideoCardSkeleton key={i} className="w-[17rem] shrink-0 sm:w-[18.5rem]" />
        ))}
      </div>
    </div>
  );
}
