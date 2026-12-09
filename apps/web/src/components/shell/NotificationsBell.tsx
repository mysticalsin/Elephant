import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { When } from '@/components/share/When';
import { screeningsHref } from '@/components/shell/nav';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { describeNotification } from '@/lib/notification-text';
import {
  NOTIFICATIONS_KEY,
  useMarkRead,
  useNotificationList,
  type NotificationItem,
} from '@/lib/portal';

export const NOTIFICATIONS_POLL_MS = 60_000;
const PAGE = 100;

interface UnreadPage {
  items: { id: string }[];
  nextCursor: string | null;
}

/** Unread count: exact up to one page, `99+` beyond. */
export function unreadLabel(page: UnreadPage | undefined): string | null {
  if (!page || page.items.length === 0) return null;
  return page.nextCursor ? `${PAGE - 1}+` : String(page.items.length);
}

function Item({ item, onNavigate }: { item: NotificationItem; onNavigate: () => void }) {
  const markRead = useMarkRead();
  const me = useMe();
  const described = describeNotification(item);
  const text = described.text;
  const to = screeningsHref(me.data?.sections, described.to);
  const unread = item.readAt === null;

  const body = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 size-1.5 shrink-0 rounded-full',
          unread ? 'bg-primary' : 'bg-transparent',
        )}
      />
      <span className="min-w-0 flex-1">
        {unread ? <span className="sr-only">Unread. </span> : null}
        <span
          className={cn(
            'block text-[13px] leading-snug',
            unread ? 'font-medium text-heading' : 'text-foreground',
          )}
        >
          {text}
        </span>
        <When ms={item.createdAt} className="mt-1 block text-[11.5px] text-muted-foreground" />
      </span>
    </>
  );

  return (
    <li className="flex items-start gap-2 border-b border-divider px-3 py-2 last:border-0">
      {to ? (
        <Link
          to={to}
          onClick={() => {
            if (unread) markRead.mutate(item.id);
            onNavigate();
          }}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-[6px] px-2 py-1.5 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
        >
          {body}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-start gap-2.5 rounded-[6px] px-2 py-1.5">
          {body}
        </div>
      )}
      {unread ? (
        <Button
          variant="ghost"
          size="sm"
          loading={markRead.isPending}
          onClick={() => markRead.mutate(item.id)}
          aria-label={`Mark as read: ${text}`}
          className="mt-0.5 h-7 shrink-0 rounded-[6px] px-2 text-xs text-muted-foreground hover:text-heading"
        >
          Mark as read
        </Button>
      ) : null}
    </li>
  );
}

function Panel({ onNavigate }: { onNavigate: () => void }) {
  const list = useNotificationList(true);
  const markRead = useMarkRead();
  const unreadIds = list.items.filter((n) => n.readAt === null).map((n) => n.id);

  return (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-border bg-surface-subtle px-5 py-4 pr-14">
        <div>
          <SheetTitle className="text-[15px] font-semibold tracking-[-0.01em] text-heading">
            Notifications
          </SheetTitle>
          <SheetDescription className="mt-0.5 text-xs text-muted-foreground">
            Videos that are ready, screenings that need a look, and forwarded links.
          </SheetDescription>
        </div>
      </div>
      {unreadIds.length > 1 ? (
        <div className="flex items-center justify-between border-b border-border bg-card px-4 py-1.5">
          <span className="text-[11.5px] font-medium text-muted-foreground tabular-nums">
            {unreadIds.length} unread
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => unreadIds.forEach((id) => markRead.mutate(id))}
            className="h-7 rounded-[6px] px-2 text-xs"
          >
            <CheckCheck aria-hidden="true" className="size-3.5" />
            Mark all as read
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isPending ? (
          <div role="status" className="grid gap-2 p-4">
            <span className="sr-only">Loading notifications</span>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-[6px]" />
            ))}
          </div>
        ) : list.isError ? (
          <div role="alert" className="grid justify-items-center gap-3 px-6 py-10 text-center">
            <p className="text-sm text-muted-foreground">Notifications could not be loaded.</p>
            <Button variant="secondary" size="sm" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </div>
        ) : list.items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 pb-8 pt-12 text-center">
            <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-muted-foreground">
              <BellOff className="size-4" aria-hidden="true" />
            </span>
            <p className="text-[13px] font-medium text-muted-foreground">You are all caught up.</p>
          </div>
        ) : (
          <>
            <ul aria-label="Notifications">
              {list.items.map((n) => (
                <Item key={n.id} item={n} onNavigate={onNavigate} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <div className="flex justify-center border-t border-divider p-3">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  Load more
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'unread'],
    queryFn: ({ signal }) =>
      api<UnreadPage>(`/api/notifications?unread=1&limit=${PAGE}`, { signal }),
    refetchInterval: NOTIFICATIONS_POLL_MS,
    staleTime: NOTIFICATIONS_POLL_MS / 2,
  });
  const count = unreadLabel(data);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-[30px] rounded-[6px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
          aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
        >
          <Bell className="size-4" aria-hidden="true" />
          {count ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-[5px] bg-primary px-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-primary-foreground ring-2 ring-card"
            >
              {count}
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-[min(25rem,calc(100%-2rem))] border-l border-border bg-card p-0">
        {open ? <Panel onNavigate={() => setOpen(false)} /> : null}
      </SheetContent>
    </Sheet>
  );
}
