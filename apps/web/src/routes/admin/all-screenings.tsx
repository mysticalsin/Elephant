import { Ban, MonitorPlay } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ConfirmDialog } from '@/components/admin/ConfirmDialog';
import {
  isStatus,
  ListSkeleton,
  ShareTable,
  STATUS_EMPTY,
  STATUS_TABS,
} from '@/components/share/ShareTable';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Label } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { errorMessage, useStaff } from '@/lib/portal';
import { useRevokeShare, useShareList, type ListStatus, type ShareListItem } from '@/lib/shares';

const ANYONE = 'anyone';

/** Revoke from the list: the link stops working at once. The server's refusal, if any, stays in the dialog. */
function RevokeRow({ share }: { share: ShareListItem }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const revoke = useRevokeShare(share.id);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        className="text-danger hover:border-danger"
        aria-label={`Revoke screening ${share.title}`}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <Ban aria-hidden="true" />
        Revoke
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Revoke this screening?"
        description={
          <>
            <p>
              “{share.title}”, created by {share.createdBy.name ?? 'an unknown user'}. The link
              stops working straight away and nobody can open it again.
            </p>
            <p>
              A video that is already playing can carry on for a few minutes. This cannot be undone.
            </p>
          </>
        }
        confirmLabel="Revoke screening"
        cancelLabel="Keep screening"
        danger
        pending={revoke.isPending}
        error={error}
        onConfirm={() =>
          revoke.mutate(undefined, {
            onSuccess: () => {
              toast.success({ title: 'Screening revoked' });
              setOpen(false);
            },
            onError: (err) => setError(errorMessage(err)),
          })
        }
      />
    </>
  );
}

/** Every screening at Mantu, with a creator filter and a revoke action. */
export default function AllScreeningsPage() {
  const [params, setParams] = useSearchParams();
  const statusParam = params.get('status');
  const status: ListStatus = isStatus(statusParam) ? statusParam : 'active';
  const creator = params.get('creator') ?? '';
  const staff = useStaff();
  const list = useShareList('all', status, creator || undefined);

  const update = (next: { status?: ListStatus; creator?: string }) => {
    const search = new URLSearchParams(params);
    const s = next.status ?? status;
    const c = next.creator ?? creator;
    if (s === 'active') search.delete('status');
    else search.set('status', s);
    if (c) search.set('creator', c);
    else search.delete('creator');
    setParams(search, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="All screenings"
        description="Every screening created at Mantu, with who has watched. Revoke one to stop its link working."
      />

      <Tabs value={status} onValueChange={(v) => isStatus(v) && update({ status: v })}>
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <TabsList aria-label="Filter by status" className="self-start">
            {STATUS_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="w-full sm:w-72">
            <Label htmlFor="creator-filter">Created by</Label>
            <Select
              value={creator || ANYONE}
              onValueChange={(v) => update({ creator: v === ANYONE ? '' : v })}
            >
              <SelectTrigger id="creator-filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANYONE}>Anyone</SelectItem>
                {staff.items.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name || u.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
              title={creator ? 'No screenings from this person' : STATUS_EMPTY[status].title}
              description={
                creator
                  ? 'Choose another person, or show everyone.'
                  : 'Screenings appear here as soon as staff share videos.'
              }
              {...(creator
                ? { action: <Button onClick={() => update({ creator: '' })}>Show everyone</Button> }
                : {})}
            />
          ) : (
            <>
              <ShareTable
                items={list.items}
                showOwner
                renderAction={(s) => (s.status === 'active' ? <RevokeRow share={s} /> : null)}
              />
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
