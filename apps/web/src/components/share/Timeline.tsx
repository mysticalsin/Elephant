import { CirclePlay, DoorOpen, Flag, type LucideIcon } from 'lucide-react';
import type { ShareItem, ShareDetail } from '@/lib/shares';
import { When } from './When';

type Event = ShareDetail['timeline'][number];

const KINDS: Partial<Record<Event['type'], { Icon: LucideIcon; verb: string }>> = {
  open: { Icon: DoorOpen, verb: 'opened' },
  play: { Icon: CirclePlay, verb: 'started' },
  complete: { Icon: Flag, verb: 'watched to the end' },
};

/**
 * The latest activity, newest first. Progress ticks are left out: they are bookkeeping, not something a sender
 * wants to read line by line.
 */
export function Timeline({
  events,
  items,
}: {
  events: readonly Event[];
  items: readonly ShareItem[];
}) {
  const titles = new Map(items.map((i) => [i.videoId, i.title]));
  const shown = events.filter((e) => KINDS[e.type]);
  if (shown.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing to show yet.</p>;
  }
  return (
    <ol aria-label="Activity" className="grid grid-cols-1 gap-1">
      {shown.map((e, i) => {
        const kind = KINDS[e.type];
        if (!kind) return null;
        return (
          <li
            key={`${e.at}-${e.email}-${e.type}-${i}`}
            className="flex items-start gap-3 rounded-2xl px-3 py-2.5 hover:bg-accent/40"
          >
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
              <kind.Icon className="size-4" aria-hidden="true" />
            </span>
            <p className="min-w-0 flex-1 text-sm leading-6">
              <span className="font-medium text-foreground">{e.email}</span> {kind.verb}{' '}
              <span className="text-foreground">{titles.get(e.videoId) ?? 'a video'}</span>
            </p>
            <When ms={e.at} className="shrink-0 text-xs leading-6 text-muted-foreground" />
          </li>
        );
      })}
    </ol>
  );
}
