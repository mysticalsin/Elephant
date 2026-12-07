import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { PricingQuote } from '@/lib/velocity';

/** Public Modular Pricing Quote & Buyer Acceptance (/quote/:slug) (#41). */
export default function QuotePublicPage() {
  const { slug = '' } = useParams();
  const [email, setEmail] = useState('');
  const q = useQuery({
    queryKey: ['public-quote', slug],
    queryFn: () => api<{ quote: PricingQuote }>(`/api/public/quotes/${slug}`),
  });

  const acceptMut = useMutation({
    mutationFn: () =>
      api(`/api/public/quotes/${slug}/accept`, {
        method: 'POST',
        body: { signerEmail: email.trim() },
      }),
    onSuccess: () => void q.refetch(),
  });

  if (q.isLoading) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Loading Modular Quote…</div>;
  if (!q.data) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Quote not found.</div>;

  const { quote } = q.data;
  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-2xl rounded-3xl border border-border bg-card p-8 shadow-lg space-y-6">
        <div>
          <div className="text-xs font-semibold uppercase text-primary">Interactive Pricing Proposal</div>
          <h1 className="text-2xl font-semibold">{quote.accountName}</h1>
        </div>
        <div className="space-y-2">
          {quote.lineItemsJson.map((item, i) => (
            <div key={i} className="flex justify-between rounded-xl border border-border p-3 text-sm">
              <span>{item.name} × {item.qty}</span>
              <span className="font-semibold">${(item.qty * item.unitPriceUsd).toLocaleString()}</span>
            </div>
          ))}
        </div>
        <div className="rounded-xl bg-muted/60 p-4 flex items-center justify-between">
          <span className="text-sm font-medium">Total ({quote.discountPct}% discount applied)</span>
          <span className="text-xl font-bold">${quote.totalUsd.toLocaleString()} {quote.currency}</span>
        </div>

        {quote.approvalStatus === 'accepted' ? (
          <div className="rounded-xl bg-emerald-500/15 p-4 text-sm text-emerald-700 dark:text-emerald-300">
            Accepted by {quote.acceptedByEmail}.
          </div>
        ) : quote.approvalStatus === 'pending_approval' ? (
          <div className="rounded-xl bg-amber-500/15 p-4 text-sm text-amber-700 dark:text-amber-300">
            Pending internal commercial approval before electronic acceptance.
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              acceptMut.mutate();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="q-email">Authorized signer work email</Label>
              <Input id="q-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <Button type="submit" disabled={acceptMut.isPending}>Accept Proposal &amp; Lock Pricing</Button>
          </form>
        )}
      </div>
    </div>
  );
}
