import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { api } from '@/lib/api';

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

export function NotificationsBell() {
  const { data } = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: ({ signal }) =>
      api<UnreadPage>(`/api/notifications?unread=1&limit=${PAGE}`, { signal }),
    refetchInterval: NOTIFICATIONS_POLL_MS,
    staleTime: NOTIFICATIONS_POLL_MS / 2,
  });
  const count = unreadLabel(data);
  const unread = data?.items.length ?? 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
        >
          <Bell aria-hidden="true" />
          {count ? (
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-primary px-1 text-[0.6875rem] font-medium tabular-nums text-primary-foreground ring-2 ring-background"
            >
              {count}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <DropdownMenuLabel>Notifications</DropdownMenuLabel>
        <div className="flex flex-col items-center gap-3 px-6 pb-8 pt-6 text-center">
          <span className="inline-flex h-11 w-[4.5rem] items-center justify-center rounded-full bg-accent text-accent-foreground">
            {unread > 0 ? (
              <Bell className="size-5" aria-hidden="true" />
            ) : (
              <BellOff className="size-5" aria-hidden="true" />
            )}
          </span>
          <p className="text-sm text-muted-foreground">
            {unread > 0
              ? `You have ${count} unread ${unread === 1 ? 'notification' : 'notifications'}.`
              : 'You are all caught up.'}
          </p>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
