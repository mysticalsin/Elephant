import type { LinkedinAccountRecord, MailboxRecord } from '@vision/gtm-contract';
import { AlertTriangle, Gauge, Mail, ShieldCheck, UserCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

function MeterBar({
  label,
  used,
  limit,
  sublabel,
  tone = 'primary',
}: {
  label: string;
  used: number;
  limit: number;
  sublabel?: string;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
}) {
  const safeLimit = Math.max(1, limit);
  const pct = Math.min(100, Math.round((used / safeLimit) * 100));
  const resolvedTone = pct >= 95 ? 'danger' : pct >= 80 ? 'warning' : tone;
  const barClass =
    resolvedTone === 'danger'
      ? 'bg-danger'
      : resolvedTone === 'warning'
        ? 'bg-warning-text'
        : resolvedTone === 'success'
          ? 'bg-success-text'
          : 'bg-primary';

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="font-mono tabular-nums text-muted-foreground">
          {used} / {limit} ({pct}%)
        </span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit}
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-300', barClass)}
          style={{ width: `${pct}%` }}
        />
      </div>
      {sublabel ? <p className="text-[0.7rem] text-muted-foreground">{sublabel}</p> : null}
    </div>
  );
}

export interface RateMeterPanelProps {
  mailboxes: readonly MailboxRecord[];
  linkedinAccounts: readonly LinkedinAccountRecord[];
  className?: string;
}

/**
 * Elephant sending pace and deliverability guardrails for email mailboxes
 * and LinkedIn outreach accounts.
 */
export function RateMeterPanel({ mailboxes, linkedinAccounts, className }: RateMeterPanelProps) {
  const totalEmailToday = mailboxes.reduce((sum, m) => sum + m.sent_today, 0);
  const totalEmailDailyCap = mailboxes.reduce((sum, m) => sum + m.daily_cap, 0);
  const totalEmailHour = mailboxes.reduce((sum, m) => sum + m.sent_this_hour, 0);
  const totalEmailHourlyCap = mailboxes.reduce((sum, m) => sum + m.hourly_cap, 0);

  const totalLiInvitesToday = linkedinAccounts.reduce((sum, a) => sum + a.invites_today, 0);
  const totalLiInvites7d = linkedinAccounts.reduce((sum, a) => sum + a.invites_7d, 0);
  const totalLiDmsToday = linkedinAccounts.reduce((sum, a) => sum + a.dms_today, 0);
  const liDailyCap = Math.max(20, linkedinAccounts.length * 20);
  const liWeeklyCap = Math.max(100, linkedinAccounts.length * 100);
  const quarantinedCount = linkedinAccounts.filter((a) => Boolean(a.quarantined_until)).length;

  return (
    <section
      aria-label="Sending pace and rate guardrails"
      className={cn(
        'rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Pacing Guardrails
          </p>
          <h3 className="mt-1 text-lg font-semibold text-heading">
            Deliverability &amp; Rate Meters
          </h3>
        </div>
        <span
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-averse text-pousse dark:bg-accent dark:text-pousse"
          aria-hidden="true"
        >
          <Gauge className="size-5" />
        </span>
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div className="space-y-4 rounded-2xl border border-border bg-background/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-heading">
              <Mail className="size-4 text-primary" aria-hidden="true" />
              Email Mailboxes ({mailboxes.length})
            </span>
            <Badge
              tone="neutral"
              className="rounded-[6px] bg-accent font-mono text-accent-foreground"
            >
              Warmup enforced
            </Badge>
          </div>
          <MeterBar
            label="Hourly email cap"
            used={totalEmailHour}
            limit={totalEmailHourlyCap || 20}
            tone="primary"
          />
          <MeterBar
            label="Daily email cap"
            used={totalEmailToday}
            limit={totalEmailDailyCap || 100}
            tone="success"
            sublabel="Auto-throttled if 7d bounce > 2% or complaint > 0.1%."
          />
        </div>

        <div className="space-y-4 rounded-2xl border border-border bg-background/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-heading">
              <UserCheck className="size-4 text-primary" aria-hidden="true" />
              LinkedIn Accounts ({linkedinAccounts.length})
            </span>
            {quarantinedCount > 0 ? (
              <Badge tone="danger" className="rounded-[6px]">
                <AlertTriangle aria-hidden="true" /> {quarantinedCount} Quarantined
              </Badge>
            ) : (
              <Badge tone="success" className="rounded-[6px]">
                Circuit clear
              </Badge>
            )}
          </div>
          <MeterBar
            label="Daily invites"
            used={totalLiInvitesToday}
            limit={liDailyCap}
            tone="primary"
          />
          <MeterBar
            label="Rolling 7-day invites"
            used={totalLiInvites7d}
            limit={liWeeklyCap}
            tone="warning"
            sublabel={`DMs sent today: ${totalLiDmsToday} · 72h circuit breaker on any restriction signal.`}
          />
        </div>
      </div>

      <p className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-xs font-medium text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-success-text" aria-hidden="true" />
        Nothing dispatches without explicit human approval, hash verification, and live pacing
        checks.
      </p>
    </section>
  );
}
