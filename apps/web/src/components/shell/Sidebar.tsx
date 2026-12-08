import { NavLink } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/auth';
import { navFor, type NavItem } from './nav';

function NavGroup({
  items,
  onNavigate,
  tone = 'plain',
}: {
  items: readonly NavItem[];
  onNavigate?: (() => void) | undefined;
  tone?: 'plain' | 'bid';
}) {
  return (
    <ul className="grid gap-0.5">
      {items.map(({ to, label, icon: Icon, end }) => (
        <li key={to}>
          <NavLink
            to={to}
            end={end ?? false}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                tone === 'bid'
                  ? 'group flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 ease-standard'
                  : 'group flex h-10 items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors duration-150 ease-standard',
                tone === 'bid'
                  ? isActive
                    ? 'bg-white/15 text-white'
                    : 'text-white/85 hover:bg-white/10 hover:text-white'
                  : isActive
                    ? 'bg-averse text-white shadow-xs dark:bg-pousse dark:text-averse'
                    : 'text-foreground hover:bg-accent hover:text-accent-foreground',
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className="size-[1.125rem] shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words text-left">{label}</span>
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      tone === 'bid' ? 'bg-pousse' : 'bg-pousse dark:bg-averse',
                    )}
                  />
                ) : null}
              </>
            )}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

/** Navigation shared by the desktop sidebar and the mobile sheet. */
export function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const { data: user } = useMe();
  const nav = navFor(user?.sections ?? []);
  const bids = nav.primary.filter((item) => item.section === 'bid');
  const gtm = nav.primary.filter((item) => item.section.startsWith('gtm.'));
  const primary = nav.primary.filter(
    (item) => item.section !== 'bid' && !item.section.startsWith('gtm.'),
  );
  return (
    <div className="flex h-full flex-col gap-7 overflow-y-auto px-4 py-6">
      <div className="px-2">
        <Lockup />
      </div>
      <nav aria-label="Primary" className="grid gap-5">
        {bids.length > 0 ? (
          <section
            aria-label="Bids"
            className="grid gap-1 rounded-2xl border border-averse-mid/60 bg-averse p-2 text-white shadow-xs"
          >
            <div className="flex items-center justify-between px-3.5 pb-0 pt-2.5">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-pousse">
                Bids
              </p>
              <span
                aria-hidden="true"
                className="inline-flex items-center rounded-[6px] bg-pousse px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-averse"
              >
                Active
              </span>
            </div>
            <p className="px-3.5 pb-2 text-sm font-medium leading-snug text-white">
              Open Bid Pipeline
            </p>
            <NavGroup items={bids} onNavigate={onNavigate} tone="bid" />
          </section>
        ) : null}
        {gtm.length > 0 ? (
          <section
            aria-label="GTM"
            className="grid gap-1 rounded-2xl border border-border bg-bruine/75 p-2 dark:bg-muted/50"
          >
            <div className="flex items-center justify-between px-3.5 pb-1 pt-2">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-ardoise dark:text-muted-foreground">
                GTM Engine
              </p>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-pousse" />
            </div>
            <NavGroup items={gtm} onNavigate={onNavigate} />
          </section>
        ) : null}
        {primary.length > 0 ? <NavGroup items={primary} onNavigate={onNavigate} /> : null}
        {nav.admin.length > 0 ? <NavGroup items={nav.admin} onNavigate={onNavigate} /> : null}
      </nav>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-card lg:block">
      <SidebarContent />
    </aside>
  );
}
