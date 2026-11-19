import { Clapperboard, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Hero, HeroSkeleton } from '@/components/library/Hero';
import { RailSkeleton, VideoRail } from '@/components/library/Rail';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useMe } from '@/lib/auth';
import { useTaxonomy, useVideoList, type ListOptions, type Term } from '@/lib/library';

const RAIL_SIZE = 12;

/** A rail that shows nothing when there is nothing to show (an empty service line, an empty section). */
function ListRail({
  title,
  href,
  options,
  skip = 0,
}: {
  title: string;
  href?: string;
  options: ListOptions;
  /** Videos already shown elsewhere on the page (the hero). */
  skip?: number;
}) {
  const list = useVideoList({ ...options, limit: RAIL_SIZE + skip });
  if (list.isPending) return <RailSkeleton label={title} />;
  const videos = list.data?.items.slice(skip) ?? [];
  if (videos.length === 0) return null;
  return <VideoRail title={title} videos={videos} {...(href ? { href } : {})} />;
}

function ServiceLineRail({ term }: { term: Term }) {
  return <ListRail title={term.name} options={{ filters: { serviceLine: term.id } }} />;
}

/** The library: the latest video as a featured hero, then rails by recency, service line and section. */
export default function HomePage() {
  const me = useMe();
  const latest = useVideoList({ limit: 1 });
  const taxonomy = useTaxonomy();
  const featured = latest.data?.items[0];

  let top;
  if (latest.isPending) {
    top = <HeroSkeleton />;
  } else if (latest.isError) {
    top = (
      <EmptyState
        icon={TriangleAlert}
        title="The library could not be loaded"
        description="Check your connection, then try again."
        action={<Button onClick={() => void latest.refetch()}>Try again</Button>}
      />
    );
  } else if (!featured) {
    top = (
      <EmptyState
        icon={Clapperboard}
        title="No videos yet"
        description={
          me.data?.sections?.includes('platform.admin')
            ? 'Upload a final-cut video, review what Vision detected, then publish it to the library.'
            : 'Videos appear here once an admin has published them.'
        }
        action={
          me.data?.sections?.includes('platform.admin') ? (
            <Button asChild>
              <Link to="/admin/upload">Upload a video</Link>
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
      <h1 className="sr-only">Library</h1>
      {top}
      {featured ? (
        <div className="mt-12 grid gap-10">
          <ListRail title="Latest" options={{}} skip={1} />
          {(taxonomy.data?.serviceLines ?? []).map((term) => (
            <ServiceLineRail key={term.id} term={term} />
          ))}
          <ListRail title="Customers" href="/customers" options={{ section: 'customers' }} />
          <ListRail title="Anonymised" href="/anonymised" options={{ section: 'anonymised' }} />
        </div>
      ) : null}
    </>
  );
}
