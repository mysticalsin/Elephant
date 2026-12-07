import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { Clock, DollarSign, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import type { ExecutiveBrief } from '@/lib/growth';

/** Public "Forward to My Boss" 60-Second Executive Brief (/brief/:token) (#40). */
export default function ExecutiveBriefPage() {
  const { token = '' } = useParams();
  const q = useQuery({
    queryKey: ['exec-brief', token],
    queryFn: () => api<{ brief: ExecutiveBrief }>(`/api/public/growth/briefs/${token}`),
  });

  if (q.isLoading) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Loading Executive Brief…</div>;
  if (!q.data) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Executive brief not found.</div>;

  const { brief } = q.data;
  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-2xl rounded-3xl border border-border bg-card p-8 shadow-lg space-y-6">
        <div className="space-y-1">
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">
            60-Second Executive Brief · Prepared for {brief.bossTitle}
          </div>
          <h1 className="text-2xl font-semibold">{brief.headline}</h1>
          {brief.championName && (
            <p className="text-xs text-muted-foreground">Forwarded by {brief.championName}</p>
          )}
        </div>

        <div className="grid gap-4">
          <div className="rounded-2xl border border-border p-4 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <DollarSign className="h-4 w-4 text-primary" /> Economic Impact & Payback
            </div>
            <p className="text-sm text-muted-foreground">{brief.roiSummary}</p>
          </div>
          <div className="rounded-2xl border border-border p-4 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-primary" /> Security, Privacy & Governance
            </div>
            <p className="text-sm text-muted-foreground">{brief.securitySummary}</p>
          </div>
          <div className="rounded-2xl border border-border p-4 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Clock className="h-4 w-4 text-primary" /> Implementation & Risk Cap
            </div>
            <p className="text-sm text-muted-foreground">{brief.timelineSummary}</p>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground">
          <span>Powered by Elephant</span>
          <Link to="/try" className="text-primary underline">Clone this Executive Brief for your team →</Link>
        </div>
      </div>
    </div>
  );
}
