import { MonitorPlay, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FlaggedBadge, StatusBadge } from '@/components/share/StatusBadge';
import { When } from '@/components/share/When';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { useShareList, type ListStatus, type ShareListItem, type ShareScope } from '@/lib/shares';

const TABS: { value: ListStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'all', label: 'All' },
];

const EMPTY: Record<ListStatus, { title: string; description: string }> = {
  active: {
    title: 'No active screenings',
    description: 'Pick videos in the library, add them to your reel and create a screening.',
  },
  expired: {
    title: 'No expired screenings',
    description: 'Screenings appear here once their expiry date has passed.',
  },
  revoked: {
    title: 'No revoked screenings',
    description: 'Screenings you revoke appear here. Their links stop working straight away.',
  },
  all: {
    title: 'No screenings yet',
    description: 'Pick videos in the library, add them to your reel and create a screening.',
  },
};

const isStatus = (v: string | null): v is ListStatus => TABS.some((t) => t.value === v);

function Expiry({ item }: { item: ShareListItem }) {
  if (item.revokedAt !== null) return <span className="text-muted-foreground">Revoked</span>;
  if (item.expiresAt === null) return <span>Never</span>;
  return <When ms={item.expiresAt} />;
}

const head =
  'px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground';
const num = 'hidden px-4 py-4 text-right tabular-nums md:table-cell';

function ShareTable({ items, showOwner }: { items: ShareListItem[]; showOwner: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-card">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Screenings</caption>
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th scope="col" className={head}>
              Screening
            </th>
            <th scope="col" className={cn(head, 'hidden text-right md:table-cell')}>
              Videos
            </th>
            <th scope="col" className={cn(head, 'hidden text-right md:table-cell')}>
              Viewers
            </th>
            <th scope="col" className={cn(head, 'hidden text-right md:table-cell')}>
              Opens
            </th>
            <th scope="col" className={cn(head, 'hidden text-right md:table-cell')}>
              Plays
            </th>
            <th scope="col" className={cn(head, 'hidden lg:table-cell')}>
              Created
            </th>
            <th scope="col" className={head}>
              Expires
            </th>
            <th scope="col" className={head}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr
              key={s.id}
              onClick={(e) => {
                // The title link is the real control; the rest of the row is a bigger target for the mouse.
                if ((e.target as HTMLElement).closest('a,button')) return;
                void navigate(`/screenings/${s.id}`);
              }}
              className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-accent/50"
            >
              <th scope="row" className="max-w-0 px-4 py-4 text-left font-normal">
                <Link
                  to={`/screenings/${s.id}`}
                  className="block truncate text-base font-medium text-heading no-underline hover:underline"
                >
                  {s.title}
                </Link>
                <p className="mt-0.5 truncate text-xs text-muted-foreground md:hidden">
                  {s.itemCount} {s.itemCount === 1 ? 'video' : 'videos'} ·{' '}
                  {formatNumber(s.viewerCount)} {s.viewerCount === 1 ? 'viewer' : 'viewers'} ·{' '}
                  {formatNumber(s.opens)} {s.opens === 1 ? 'open' : 'opens'}
                </p>
                {showOwner ? (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    By {s.createdBy.name ?? 'Unknown'}
                  </p>
                ) : null}
              </th>
              <td className={num}>{formatNumber(s.itemCount)}</td>
              <td className={num}>{formatNumber(s.viewerCount)}</td>
              <td className={num}>{formatNumber(s.opens)}</td>
              <td className={num}>{formatNumber(s.plays)}</td>
              <td className="hidden px-4 py-4 text-muted-foreground lg:table-cell">
                <When ms={s.createdAt} />
              </td>
              <td className="whitespace-nowrap px-4 py-4">
                <Expiry item={s} />
              </td>
              <td className="px-4 py-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={s.status} />
                  {s.flaggedAt !== null ? <FlaggedBadge /> : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">Loading screenings</span>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-16 w-full rounded-2xl" />
      ))}
    </div>
  );
}

export default function ScreeningsPage() {
  const me = useMe().data;
  const isAdmin = me?.role === 'admin';
  const [params, setParams] = useSearchParams();
  const statusParam = params.get('status');
  const status: ListStatus = isStatus(statusParam) ? statusParam : 'active';
  const scope: ShareScope = isAdmin && params.get('scope') === 'all' ? 'all' : 'mine';
  const list = useShareList(scope, status);

  const update = (next: { status?: ListStatus; scope?: ShareScope }) => {
    const search = new URLSearchParams(params);
    const s = next.status ?? status;
    const sc = next.scope ?? scope;
    if (s === 'active') search.delete('status');
    else search.set('status', s);
    if (sc === 'mine') search.delete('scope');
    else search.set('scope', sc);
    setParams(search, { replace: true });
  };

  return (
    <>
      <PageHeader
        title={scope === 'all' ? 'All screenings' : 'My screenings'}
        description={
          scope === 'all'
            ? 'Every screening created at Mantu, with who has watched.'
            : 'The links you have shared, and who has watched them.'
        }
        actions={
          <Button asChild>
            <Link to="/screenings/new">
              <Plus aria-hidden="true" />
              New screening
            </Link>
          </Button>
        }
      />

      <Tabs value={status} onValueChange={(v) => isStatus(v) && update({ status: v })}>
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <TabsList aria-label="Filter by status">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {isAdmin ? (
            <div
              role="group"
              aria-label="Whose screenings"
              className="inline-flex items-center gap-1 rounded-full bg-muted p-1"
            >
              {(
                [
                  ['mine', 'Mine'],
                  ['all', 'Everyone'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={scope === value}
                  onClick={() => update({ scope: value })}
                  className={cn(
                    'inline-flex h-9 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                    scope === value
                      ? 'bg-card text-heading shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <TabsContent
          value={status}
          className={cn(
            'mt-0',
            list.isFetching && !list.isPending && 'opacity-70 transition-opacity',
          )}
        >
          {list.isPending ? (
            <ListSkeleton />
          ) : list.isError ? (
            <EmptyState
              icon={MonitorPlay}
              title="Could not load screenings"
              description={list.error.message}
              action={<Button onClick={() => void list.refetch()}>Try again</Button>}
            />
          ) : list.items.length === 0 ? (
            <EmptyState
              icon={MonitorPlay}
              title={EMPTY[status].title}
              description={EMPTY[status].description}
              action={
                <Button asChild>
                  <Link to="/">Browse the library</Link>
                </Button>
              }
            />
          ) : (
            <>
              <ShareTable items={list.items} showOwner={scope === 'all'} />
              {list.hasNextPage ? (
                <div className="mt-6 flex justify-center">
                  <Button
                    variant="secondary"
                    loading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    Load more
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
