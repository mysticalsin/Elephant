import { useQuery } from '@tanstack/react-query';
import { Clapperboard, ListChecks, TriangleAlert } from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { ElephantCommandCenter } from '@/components/gtm/ElephantCommandCenter';
import { Hero, HeroSkeleton } from '@/components/library/Hero';
import { RailSkeleton, VideoRail } from '@/components/library/Rail';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { firstPlace } from '@/components/shell/nav';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { useLibraryRails, useVideoList } from '@/lib/library';
import { useViewerMeta } from '@/lib/viewer';

const RAIL_SIZE = 12;

function emptyLibraryCue(sections: readonly string[]): {
  description: string;
  action?: { href: string; label: string };
} {
  if (sections.includes('platform.admin')) {
    return {
      description:
        'Upload a finished video, review what was found, then publish it to the library.',
      action: { href: '/admin/upload', label: 'Upload a video' },
    };
  }
  if (sections.includes('shares')) {
    return {
      description:
        'Nothing is published yet. You can open your screenings, and videos show up here after an admin publishes them.',
      action: { href: '/screenings', label: 'Go to my screenings' },
    };
  }
  if (sections.includes('knowledge')) {
    return {
      description:
        'Nothing is published yet. You can open Knowledge, and videos show up here after an admin publishes them.',
      action: { href: '/knowledge', label: 'Open Knowledge' },
    };
  }
  return { description: 'Nothing is published yet. Ask an admin to publish a video.' };
}

/** True when the caller can see a video that is not in the published library yet. */
function useUnpublished(enabled: boolean) {
  return useQuery({
    queryKey: ['library', 'unpublished'],
    enabled,
    queryFn: async ({ signal }) => {
      const [queue, processing, needsReview] = await Promise.all([
        api<{ items: unknown[] }>('/api/admin/review-queue', { signal }),
        api<{ items: unknown[] }>('/api/admin/videos?versionStatus=processing&limit=1', { signal }),
        api<{ items: unknown[] }>('/api/admin/videos?status=needs_review&limit=1', { signal }),
      ]);
      return queue.items.length > 0 || processing.items.length > 0 || needsReview.items.length > 0;
    },
  });
}

/** The rails under the hero, from one payload. The featured video is not repeated in Latest. */
function HomeRails({ featuredId }: { featuredId: string }) {
  const rails = useLibraryRails();
  if (rails.isPending) {
    return (
      <div className="mt-12 grid gap-10">
        <RailSkeleton label="Latest" />
        <RailSkeleton label="Customers" />
        <RailSkeleton label="Anonymised" />
      </div>
    );
  }
  if (rails.isError || !rails.data) {
    return (
      <div className="mt-12">
        <EmptyState
          icon={TriangleAlert}
          title="The library could not be loaded"
          description="Check your connection, then try again."
          action={<Button onClick={() => void rails.refetch()}>Try again</Button>}
        />
      </div>
    );
  }
  const latest = rails.data.latest.filter((video) => video.id !== featuredId).slice(0, RAIL_SIZE);
  return (
    <div className="mt-12 grid gap-10">
      {latest.length > 0 ? <VideoRail title="Latest" videos={latest} /> : null}
      {rails.data.serviceLines.map((line) => (
        <VideoRail key={line.id} title={line.name} videos={line.items.slice(0, RAIL_SIZE)} />
      ))}
      {rails.data.customers.length > 0 ? (
        <VideoRail
          title="Customers"
          href="/customers"
          videos={rails.data.customers.slice(0, RAIL_SIZE)}
        />
      ) : null}
      {rails.data.anonymised.length > 0 ? (
        <VideoRail
          title="Anonymised"
          href="/anonymised"
          videos={rails.data.anonymised.slice(0, RAIL_SIZE)}
        />
      ) : null}
    </div>
  );
}

/** Dedicated Vision video library view, usable directly at `/library` even when Macro Command Center owns `/`. */
export function VisionLibraryView() {
  const me = useMe();
  const sections = me.data?.sections ?? [];
  const libraryEnabled = sections.includes('videos');
  const latest = useVideoList({ limit: 1 }, libraryEnabled);
  const featured = latest.data?.items[0];
  const canReview = sections.includes('platform.admin');
  const libraryEmpty = libraryEnabled && latest.isSuccess && !featured;
  const unpublished = useUnpublished(libraryEmpty && canReview);

  let top;
  if (me.isPending || (libraryEnabled && latest.isPending)) {
    top = <HeroSkeleton />;
  } else if (!libraryEnabled) {
    top = null;
  } else if (latest.isError) {
    top = (
      <EmptyState
        icon={TriangleAlert}
        title="The library could not be loaded"
        description="Check your connection, then try again."
        action={<Button onClick={() => void latest.refetch()}>Try again</Button>}
      />
    );
  } else if (!featured && canReview && unpublished.isPending) {
    top = <HeroSkeleton />;
  } else if (!featured && unpublished.data) {
    top = (
      <EmptyState
        icon={ListChecks}
        title="Waiting for review"
        description="A video is waiting for review. It appears in the library once it is published."
        action={
          <Button asChild>
            <Link to="/admin/review">Review queue</Link>
          </Button>
        }
      />
    );
  } else if (!featured) {
    const cue = emptyLibraryCue(sections);
    top = (
      <EmptyState
        icon={Clapperboard}
        title="No videos yet"
        description={cue.description}
        action={
          cue.action ? (
            <Button asChild>
              <Link to={cue.action.href}>{cue.action.label}</Link>
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    top = <Hero video={featured} />;
  }

  return (
    <>
      <h1 className="sr-only">{libraryEnabled ? 'Video Library' : 'No access yet'}</h1>
      {!libraryEnabled && me.data ? (
        <EmptyState
          icon={Clapperboard}
          title="No access yet"
          description="Ask an admin to assign you a role."
        />
      ) : (
        top
      )}
      {libraryEnabled && featured ? <HomeRails featuredId={featured.id} /> : null}
    </>
  );
}

/** Home route: Macro Command Center when Elephant GTM runtime is active, otherwise Vision Library. */
export default function HomePage() {
  const me = useMe();
  const sections = me.data?.sections ?? [];
  const hasGtm = sections.includes('gtm.crm') || sections.includes('gtm.agent');
  const meta = useViewerMeta(hasGtm);
  const gtmRuntimeActive = Boolean(meta.data?.gtmRuntime) && hasGtm;
  const waitingForGtmMeta = hasGtm && meta.isPending;

  const libraryEnabled = sections.includes('videos');
  const place =
    me.data && !libraryEnabled && !waitingForGtmMeta && !gtmRuntimeActive
      ? firstPlace(sections)
      : null;

  if (waitingForGtmMeta) {
    return <HeroSkeleton />;
  }
  if (gtmRuntimeActive) {
    return <ElephantCommandCenter />;
  }
  if (place) return <Navigate to={place} replace />;
  return <VisionLibraryView />;
}
