import type { VideoCard as VideoCardData } from '@/lib/library';
import { cn } from '@/lib/cn';
import { VideoCard, VideoCardSkeleton } from './VideoCard';

const GRID = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4';

/** Cards in a responsive grid: 1 column at 360 px, 2 at 640, 3 at 1024, 4 at 1536. */
export function VideoGrid({
  videos,
  className,
}: {
  videos: readonly VideoCardData[];
  className?: string;
}) {
  return (
    <ul className={cn(GRID, className)}>
      {videos.map((video) => (
        <li key={video.id} className="flex min-w-0">
          <VideoCard video={video} className="w-full" />
        </li>
      ))}
    </ul>
  );
}

export function VideoGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div role="status" className={GRID}>
      <span className="sr-only">Loading videos</span>
      {Array.from({ length: count }, (_, i) => (
        <VideoCardSkeleton key={i} />
      ))}
    </div>
  );
}
