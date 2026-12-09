import { Check, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { videoPath, type VideoCard as VideoCardData } from '@/lib/library';
import { CustomerLine } from './CustomerLine';
import { Poster } from './Poster';
import { useReelToggle } from './ReelButton';
import { SECTION_LABEL } from './SectionCapsule';

/**
 * A library tile. The whole card is one link to the video; "Add to reel" is a sibling button laid over the
 * poster (a button inside a link is invalid), shown on hover and on keyboard focus, and always on touch screens.
 */
export function VideoCard({ video, className }: { video: VideoCardData; className?: string }) {
  const { inReel, toggle } = useReelToggle(video.id, video.title);
  return (
    <article
      className={cn(
        'group/card relative flex flex-col overflow-hidden rounded-[10px] border border-border bg-card transition-[border-color,box-shadow] duration-150 ease-standard hover:border-border-strong hover:shadow-[0_4px_12px_-6px_rgba(28,25,20,0.12)] motion-reduce:transition-none',
        className,
      )}
    >
      <Link
        to={videoPath(video.id)}
        className="flex flex-1 flex-col rounded-[10px] text-foreground no-underline focus-visible:outline-offset-[-3px]"
      >
        <Poster
          src={video.posterUrl}
          title={video.title}
          durationMs={video.durationMs}
          className="border-b border-border"
        />
        <div className="flex flex-1 flex-col gap-1.5 p-3">
          {video.section || video.serviceLine ? (
            <div className="flex flex-wrap items-center gap-1.5">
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
              {video.serviceLine ? (
                <span className="truncate text-[11.5px] font-medium text-muted-foreground">
                  {video.serviceLine.name}
                </span>
              ) : null}
            </div>
          ) : null}
          <h3 className="line-clamp-2 min-h-[2.4rem] text-[13.5px] leading-snug font-medium text-heading">
            {video.title}
          </h3>
          <CustomerLine video={video} className="text-xs text-muted-foreground" />
        </div>
      </Link>
      <button
        type="button"
        onClick={toggle}
        aria-label={`${inReel ? 'Remove from reel' : 'Add to reel'}: ${video.title}`}
        className={cn(
          'absolute right-2.5 top-2.5 inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card/95 px-2.5 text-xs font-medium text-heading shadow-sm backdrop-blur-xs transition-[opacity,background-color,border-color,color] duration-150 hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
          // Hover-capable devices reveal it on hover or focus; touch screens have no hover, so it stays visible.
          '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/card:opacity-100 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100',
          inReel &&
            'border-primary bg-primary text-primary-foreground hover:bg-primary-hover [@media(hover:hover)]:opacity-100',
        )}
      >
        {inReel ? (
          <Check className="size-3.5" aria-hidden="true" />
        ) : (
          <Plus className="size-3.5" aria-hidden="true" />
        )}
        <span aria-hidden="true">{inReel ? 'Remove from reel' : 'Add to reel'}</span>
      </button>
    </article>
  );
}

export function VideoCardSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('overflow-hidden rounded-[10px] border border-border bg-card', className)}
    >
      <Skeleton className="aspect-video w-full rounded-none border-b border-border" />
      <div className="grid gap-2 p-3">
        <Skeleton className="h-5 w-20 rounded-[5px]" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    </div>
  );
}
