import { useQuery } from '@tanstack/react-query';
import { Film } from 'lucide-react';
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { VisionPlayer, type Chapter, type GrantSource } from '@/components/player/VisionPlayer';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/auth';

interface VideoDetail {
  id: string;
  title: string;
  posterUrl: string | null;
  chapters: Chapter[];
}

/** A staff member's view of a published video. Task 20 builds the full page around this player. */
export default function VideoPage() {
  const { id = '' } = useParams();
  const me = useMe();
  const video = useQuery({
    queryKey: ['video', id],
    queryFn: () => api<VideoDetail>(`/api/videos/${encodeURIComponent(id)}`),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
  });

  const source = useMemo<GrantSource>(
    () => ({
      getGrant: (options) =>
        api(`/api/videos/${encodeURIComponent(id)}/playback-grant`, {
          method: 'POST',
          body: options?.native ? { native: true } : {},
        }),
    }),
    [id],
  );

  if (video.isPending) return <Skeleton className="aspect-video w-full max-w-5xl rounded-2xl" />;
  if (video.isError || !video.data) {
    return (
      <EmptyState
        icon={Film}
        title="Video not available"
        description="Open a video from the library to watch it here."
      />
    );
  }
  const { title, posterUrl, chapters } = video.data;
  return (
    <>
      <PageHeader title={title} />
      <div className="max-w-5xl">
        <VisionPlayer
          key={id}
          source={source}
          chapters={chapters}
          title={title}
          {...(posterUrl ? { poster: posterUrl } : {})}
          {...(me.data ? { watermarkText: me.data.email } : {})}
        />
      </div>
    </>
  );
}
