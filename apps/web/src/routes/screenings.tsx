import { Activity, ArrowRight, Eye, Link2, MonitorPlay, Plus, Share2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  isStatus,
  ListSkeleton,
  ShareTable,
  STATUS_EMPTY,
  STATUS_TABS,
} from '@/components/share/ShareTable';
import { canOpenScreenings } from '@/components/shell/nav';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { useShareList, type ListStatus, type ShareScope } from '@/lib/shares';

export default function ScreeningsPage() {
  const me = useMe().data;
  const isAdmin = me?.sections?.includes('platform.admin') ?? false;
  const canCreate = canOpenScreenings(me?.sections);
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

  const linksInView = list.items.length;
  const totalOpens = list.items.reduce((sum, item) => sum + item.opens, 0);
  const totalPlays = list.items.reduce((sum, item) => sum + item.plays, 0);
  const totalViewers = list.items.reduce((sum, item) => sum + item.viewerCount, 0);
  const activeCount = list.items.filter((item) => item.status === 'active').length;
  const currentTabLabel = STATUS_TABS.find((t) => t.value === status)?.label ?? 'Active';

  return (
    <>
      <PageHeader
        title={scope === 'all' ? 'All screenings' : 'My screenings'}
        description={
          scope === 'all'
            ? 'Every screening created at Rain, with who has watched.'
            : 'The links you have shared, and who has watched them.'
        }
        actions={
          canCreate ? (
            <Button asChild>
              <Link to="/screenings/new">
                <Plus aria-hidden="true" />
                New screening
              </Link>
            </Button>
          ) : null
        }
      />

      <section aria-label="Screenings summary" className="studio-stats mb-5">
        <div className="studio-stat">
          <span className="studio-stat-k">
            <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Links in view
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : formatNumber(linksInView)}
          </span>
          <span className="studio-stat-d">
            {list.hasNextPage
              ? 'More pages available'
              : scope === 'all'
                ? 'Workspace scope'
                : 'Personal scope'}
          </span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <Eye className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Total views
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : formatNumber(totalOpens)}
          </span>
          <span className="studio-stat-d tabular-nums">
            {formatNumber(totalPlays)} {totalPlays === 1 ? 'play' : 'plays'} ·{' '}
            {formatNumber(totalViewers)} {totalViewers === 1 ? 'viewer' : 'viewers'}
          </span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Active status
          </span>
          <span className="studio-stat-v">
            {list.isPending
              ? '...'
              : status === 'active' || status === 'all'
                ? formatNumber(activeCount)
                : currentTabLabel}
          </span>
          <span className="studio-stat-d">
            {status === 'all'
              ? `${formatNumber(linksInView - activeCount)} expired or revoked`
              : `Filter: ${currentTabLabel}`}
          </span>
        </div>

        {canCreate ? (
          <Link to="/screenings/new" className="studio-stat group text-foreground no-underline">
            <span className="studio-stat-k">
              <Share2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Quick share
            </span>
            <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold tracking-[-0.01em] text-primary">
              New screening
              <ArrowRight
                className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </span>
            <span className="studio-stat-d">Create tracked buyer link</span>
          </Link>
        ) : (
          <div className="studio-stat">
            <span className="studio-stat-k">
              <Share2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Quick share
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.01em] text-heading">
              View only
            </span>
            <span className="studio-stat-d">Screenings access required</span>
          </div>
        )}
      </section>

      <Tabs value={status} onValueChange={(v) => isStatus(v) && update({ status: v })}>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList aria-label="Filter by status">
            {STATUS_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {isAdmin ? (
            <div role="group" aria-label="Whose screenings" className="studio-seg">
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
                  data-active={scope === value ? 'true' : 'false'}
                  onClick={() => update({ scope: value })}
                  className="studio-seg-btn focus-visible:outline-2 focus-visible:outline-ring"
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
              title={STATUS_EMPTY[status].title}
              description={STATUS_EMPTY[status].description}
              action={
                <Button asChild>
                  <Link to="/">Browse the library</Link>
                </Button>
              }
            />
          ) : (
            <div className="studio-panel overflow-hidden">
              <div className="studio-panel-h justify-between border-b border-border">
                <div className="flex items-center gap-2">
                  <h2>{scope === 'all' ? 'Workspace screenings' : 'Your screenings'}</h2>
                  <span className="inline-flex h-5 items-center rounded-[5px] border border-border bg-surface-subtle px-1.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                    {formatNumber(linksInView)}
                  </span>
                </div>
                <span className="studio-pill">
                  <span
                    className={cn(
                      'studio-pill-dot',
                      status === 'active'
                        ? 'bg-[var(--studio-green)]'
                        : status === 'expired'
                          ? 'bg-[var(--studio-amber)]'
                          : status === 'revoked'
                            ? 'bg-[var(--studio-red)]'
                            : 'bg-[var(--studio-gray)]',
                    )}
                    aria-hidden="true"
                  />
                  {currentTabLabel}
                </span>
              </div>
              <div className="[&>div]:rounded-none [&>div]:border-0 [&>div]:shadow-none">
                <ShareTable items={list.items} showOwner={scope === 'all'} />
              </div>
              {list.hasNextPage ? (
                <div className="flex justify-center border-t border-divider bg-surface-subtle/50 px-4 py-3">
                  <Button
                    variant="secondary"
                    loading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    Load more
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
