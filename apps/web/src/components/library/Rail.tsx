import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { VideoCard as VideoCardData } from '@/lib/library';
import { cn } from '@/lib/cn';
import { VideoCard, VideoCardSkeleton } from './VideoCard';

export interface RailProps {
  title: string;
  /** "See all" destination. */
  href?: string;
  children: ReactNode;
  className?: string;
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A titled, horizontally scrolling row. Keyboard: Tab moves between the cards (the browser scrolls the focused card
 * into view), Left and Right arrows jump between cards, and the two arrow buttons scroll by a screen.
 * Children are `<li>` elements.
 */
export function Rail({ title, href, children, className }: RailProps) {
  const headingId = useId();
  const scroller = useRef<HTMLUListElement>(null);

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
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 id={headingId} className="text-xl sm:text-2xl">
          {title}
        </h2>
        <div className="flex items-center gap-1">
          {href ? (
            <Link
              to={href}
              className="mr-2 rounded-full px-3 py-2 text-sm font-medium text-link hover:underline"
            >
              See all<span className="sr-only"> {title}</span>
            </Link>
          ) : null}
          <Button
            variant="secondary"
            size="icon"
            className="hidden size-9 sm:inline-flex"
            aria-label={`Scroll ${title} left`}
            onClick={() => scrollBy(-1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            className="hidden size-9 sm:inline-flex"
            aria-label={`Scroll ${title} right`}
            onClick={() => scrollBy(1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      <ul
        ref={scroller}
        onKeyDown={onKeyDown}
        className="-mx-4 flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-px-4 px-4 pb-6 pt-2 [scrollbar-width:thin] sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-10 lg:scroll-px-10 lg:px-10 [&>li]:w-[17rem] [&>li]:shrink-0 [&>li]:snap-start sm:[&>li]:w-[19rem]"
      >
        {children}
      </ul>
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
    <Rail title={title} {...(href ? { href } : {})}>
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
      <Skeleton className="mb-4 h-7 w-40" />
      <div className="flex gap-5 overflow-hidden pb-6">
        {[0, 1, 2, 3, 4].map((i) => (
          <VideoCardSkeleton key={i} className="w-[17rem] shrink-0 sm:w-[19rem]" />
        ))}
      </div>
    </div>
  );
}
