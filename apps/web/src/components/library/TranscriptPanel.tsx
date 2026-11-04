import { Search, X } from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { highlightSegments, matchesQuery } from '@/lib/highlight';
import { formatDuration } from '@/lib/format';
import type { TranscriptSegment } from '@/lib/library';
import { cn } from '@/lib/cn';

/** After the viewer scrolls the list by hand, playback does not pull it back for this long. */
const MANUAL_SCROLL_GRACE_MS = 4_000;

/** The transcript segment playing at `ms`: the last one that has started (-1 before the first). */
export function segmentIndexAt(segments: readonly TranscriptSegment[], ms: number): number {
  let found = -1;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s && s.startMs <= ms) found = i;
    else break;
  }
  return found;
}

export interface TranscriptPanelProps {
  segments: readonly TranscriptSegment[];
  /** Index of the segment playing now, or -1. Pass an index, not a time, so the list renders only when it changes. */
  activeIndex: number;
  onSeek: (ms: number) => void;
  className?: string;
}

/**
 * The searchable transcript. Typing filters the list and highlights the words; choosing a line seeks the player
 * there. While playing, the current line is highlighted and kept in view, without moving the page.
 */
export const TranscriptPanel = memo(function TranscriptPanel({
  segments,
  activeIndex,
  onSeek,
  className,
}: TranscriptPanelProps) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const list = useRef<HTMLOListElement>(null);
  const lastManualScroll = useRef(0);
  const filtering = query.trim() !== '';

  const visible = useMemo(() => {
    const all = segments.map((segment, index) => ({ segment, index }));
    return filtering ? all.filter(({ segment }) => matchesQuery(segment.text, query)) : all;
  }, [segments, query, filtering]);

  // Keep the playing line in view inside the list (never scrollIntoView: that would move the whole page).
  useEffect(() => {
    const el = list.current;
    if (!el || filtering || activeIndex < 0) return;
    if (Date.now() - lastManualScroll.current < MANUAL_SCROLL_GRACE_MS) return;
    const row = el.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!row) return;
    // The list is `relative`, so the row's offsetTop is already measured from the list's own top.
    const top = row.offsetTop;
    const above = top < el.scrollTop;
    const below = top + row.offsetHeight > el.scrollTop + el.clientHeight;
    if (above || below) {
      el.scrollTo({
        top: top - el.clientHeight / 3,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
  }, [activeIndex, filtering]);

  const noteManualScroll = () => {
    lastManualScroll.current = Date.now();
  };

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className={cn(
        'flex min-h-0 flex-col rounded-3xl border border-border bg-card shadow-card',
        className,
      )}
    >
      <div className="grid gap-3 border-b border-border p-4 sm:p-5">
        <h2 id={`${inputId}-title`} className="text-lg">
          Transcript
        </h2>
        {segments.length > 0 ? (
          <div className="relative">
            <label htmlFor={inputId} className="sr-only">
              Search the transcript
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id={inputId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the transcript"
              autoComplete="off"
              className="h-11 w-full rounded-full border border-input bg-background pr-10 pl-11 text-sm text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear transcript search"
                onClick={() => setQuery('')}
                className="absolute top-1/2 right-2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
        {filtering ? (
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-muted-foreground tabular-nums"
          >
            {visible.length === 0
              ? 'No lines match'
              : `${visible.length} ${visible.length === 1 ? 'line matches' : 'lines match'}`}
          </p>
        ) : null}
      </div>

      {segments.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">This video has no transcript.</p>
      ) : (
        <ol
          ref={list}
          onWheel={noteManualScroll}
          onTouchMove={noteManualScroll}
          onKeyDown={noteManualScroll}
          className="relative max-h-[24rem] min-h-0 flex-1 overflow-y-auto p-2 lg:max-h-none"
        >
          {visible.map(({ segment, index }) => {
            const active = index === activeIndex;
            return (
              <li key={index} data-index={index}>
                <button
                  type="button"
                  onClick={() => onSeek(segment.startMs)}
                  aria-current={active ? 'true' : undefined}
                  className={cn(
                    'flex w-full gap-3 rounded-2xl px-3 py-2.5 text-left text-sm leading-relaxed transition-colors duration-150 hover:bg-accent motion-reduce:transition-none',
                    active && 'bg-accent text-accent-foreground ring-1 ring-primary/40',
                  )}
                >
                  <span className="w-11 shrink-0 pt-px font-medium text-link tabular-nums">
                    <span className="sr-only">At </span>
                    {formatDuration(segment.startMs / 1000)}
                  </span>
                  <span className="min-w-0">
                    {highlightSegments(segment.text, query).map((part, i) =>
                      part.hit ? (
                        <mark key={i} className="rounded bg-purple-soft px-0.5 text-ink">
                          {part.text}
                        </mark>
                      ) : (
                        <span key={i}>{part.text}</span>
                      ),
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
});
