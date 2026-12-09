import { Play, Share2 } from 'lucide-react';
import { Link } from 'react-router';
import { canOpenScreenings } from '@/components/shell/nav';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatDate, formatDuration } from '@/lib/format';
import { customerLine, videoPath, useVideo, type VideoCard } from '@/lib/library';
import { Poster } from './Poster';
import { SECTION_LABEL } from './SectionCapsule';

const EXCERPT = 220;

const excerpt = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= EXCERPT) return flat;
  const cut = flat.slice(0, EXCERPT);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 80)).trimEnd()}…`;
};

/** The featured video (the latest published): calm architectural studio showcase with editorial details and cinema stage. */
export function Hero({ video }: { video: VideoCard }) {
  const me = useMe();
  const detail = useVideo(video.id);
  const summary = detail.data?.summary;
  const customers = customerLine(video);
  const facts = [
    video.durationMs ? formatDuration(video.durationMs / 1000) : null,
    video.publishedAt ? formatDate(video.publishedAt) : null,
    video.serviceLine?.name ?? null,
  ].filter((f): f is string => f !== null);

  return (
    <section
      aria-labelledby="hero-title"
      className="overflow-hidden rounded-[10px] border border-border bg-card shadow-card"
    >
      <div className="grid items-stretch lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="order-2 flex flex-col justify-between gap-5 p-6 sm:p-8 lg:order-1">
          <div className="grid gap-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="studio-pill">
                <span className="studio-pill-dot bg-primary" aria-hidden="true" />
                Featured reel
              </span>
              {video.section ? (
                <span className="studio-pill">
                  <span
                    className={cn(
                      'studio-pill-dot',
                      video.section === 'customers' ? 'bg-primary' : 'bg-[var(--studio-gray)]',
                    )}
                    aria-hidden="true"
                  />
                  {SECTION_LABEL[video.section]}
                </span>
              ) : null}
            </div>
            <h2
              id="hero-title"
              className="text-xl leading-snug font-semibold tracking-[-0.02em] text-heading sm:text-2xl"
            >
              {video.title}
            </h2>
            {customers ? (
              <p className="text-[13.5px] font-medium text-foreground">{customers}</p>
            ) : null}
            {summary ? (
              <p className="max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">
                {excerpt(summary)}
              </p>
            ) : detail.isPending ? (
              <div aria-hidden="true" className="grid max-w-xl gap-2">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-4/5" />
              </div>
            ) : null}
          </div>

          <div className="grid gap-4 pt-1">
            {facts.length > 0 ? (
              <p className="border-t border-divider pt-3 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                {facts.join(' · ')}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2.5">
              <Button asChild size="lg">
                <Link to={videoPath(video.id)}>
                  <Play fill="currentColor" aria-hidden="true" />
                  Watch<span className="sr-only">: {video.title}</span>
                </Link>
              </Button>
              {canOpenScreenings(me.data?.sections) ? (
                <Button asChild size="lg" variant="secondary">
                  <Link to={`/screenings/new?videos=${encodeURIComponent(video.id)}`}>
                    <Share2 aria-hidden="true" />
                    Share<span className="sr-only">: {video.title}</span>
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <Link
          to={videoPath(video.id)}
          tabIndex={-1}
          aria-hidden="true"
          className="group/card relative order-1 flex items-center justify-center overflow-hidden border-b border-border bg-[#151514] lg:order-2 lg:border-b-0 lg:border-l"
        >
          <Poster src={video.posterUrl} title={video.title} eager className="w-full rounded-none" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/15 transition-colors duration-150 group-hover/card:bg-black/30 motion-reduce:transition-none">
            <span className="grid size-12 place-items-center rounded-full border border-border bg-card/95 text-heading shadow-sm transition-transform duration-150 ease-standard group-hover/card:scale-105 motion-reduce:transition-none sm:size-14">
              <Play
                className="ml-0.5 size-5 sm:size-6"
                fill="currentColor"
                aria-hidden="true"
              />
            </span>
          </span>
        </Link>
      </div>
    </section>
  );
}

export function HeroSkeleton() {
  return (
    <div
      role="status"
      className="overflow-hidden rounded-[10px] border border-border bg-card shadow-card"
    >
      <span className="sr-only">Loading the featured video</span>
      <div className="grid items-stretch lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="order-2 flex flex-col justify-between gap-5 p-6 sm:p-8 lg:order-1">
          <div className="grid gap-3.5">
            <Skeleton className="h-5 w-28 rounded-[5px]" />
            <Skeleton className="h-7 w-4/5" />
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
          </div>
          <div className="grid gap-3 pt-2">
            <Skeleton className="h-3.5 w-48" />
            <div className="flex gap-2.5">
              <Skeleton className="h-9 w-24 rounded-[6px]" />
              <Skeleton className="h-9 w-24 rounded-[6px]" />
            </div>
          </div>
        </div>
        <div className="order-1 border-b border-border bg-[#151514] lg:order-2 lg:border-b-0 lg:border-l">
          <Skeleton className="aspect-video w-full rounded-none opacity-25" />
        </div>
      </div>
    </div>
  );
}
