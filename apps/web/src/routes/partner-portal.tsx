import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { PartnerPortal } from '@/lib/growth';

/** Public Co-Branded Partner & Reseller Portal (/partner/:slug) (#36). */
export default function PartnerPortalPage() {
  const { slug = '' } = useParams();
  const [registered, setRegistered] = useState(false);

  const q = useQuery({
    queryKey: ['partner-portal', slug],
    queryFn: () => api<{ portal: PartnerPortal }>(`/api/public/growth/partners/${slug}`),
  });

  const regMut = useMutation({
    mutationFn: () => api(`/api/public/growth/partners/${slug}/register-deal`, { method: 'POST', body: {} }),
    onSuccess: () => {
      setRegistered(true);
      void q.refetch();
    },
  });

  if (q.isLoading) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Loading Partner Portal…</div>;
  if (!q.data) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Partner portal not found.</div>;

  const { portal } = q.data;
  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-2xl rounded-3xl border border-border bg-card p-8 shadow-lg space-y-5">
        <div className="text-xs font-semibold uppercase tracking-wide text-primary">
          Elephant × {portal.partnerName} Co-Branded Enablement Portal
        </div>
        <h1 className="text-2xl font-semibold">{portal.coBrandedHeadline}</h1>
        {portal.welcomeNote && <p className="text-sm text-muted-foreground">{portal.welcomeNote}</p>}
        <div className="rounded-xl bg-muted/60 p-4 text-sm">
          Joint deals registered through this portal: <strong>{portal.dealsRegistered}</strong>
        </div>
        {registered ? (
          <div className="rounded-xl bg-emerald-500/15 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            Deal registered with partner attribution.
          </div>
        ) : (
          <Button onClick={() => regMut.mutate()} disabled={regMut.isPending}>
            Register Co-Sell Deal
          </Button>
        )}
      </div>
    </div>
  );
}
