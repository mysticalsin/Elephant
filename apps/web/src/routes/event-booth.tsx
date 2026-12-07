import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';

/** Public Conference / Webinar QR Booth Check-In Page (/event/:slug) (#38). */
export default function EventBoothPage() {
  const { slug = '' } = useParams();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [done, setDone] = useState(false);

  const q = useQuery({
    queryKey: ['event-booth', slug],
    queryFn: () =>
      api<{ booth: { eventName: string; boothCode: string; headline: string }; qrSvg: string }>(
        `/api/public/growth/events/${slug}`,
      ),
  });

  const checkinMut = useMutation({
    mutationFn: () =>
      api(`/api/public/growth/events/${slug}/checkin`, {
        method: 'POST',
        body: { email: email.trim(), name: name.trim(), company: company.trim() },
      }),
    onSuccess: () => setDone(true),
  });

  if (q.isLoading) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Loading event check-in…</div>;
  if (!q.data) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Event booth not found.</div>;

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card p-8 shadow-lg space-y-5">
        <div className="text-xs font-semibold uppercase tracking-wide text-primary">
          {q.data.booth.eventName} {q.data.booth.boothCode ? `· Booth ${q.data.booth.boothCode}` : ''}
        </div>
        <h1 className="text-2xl font-semibold">{q.data.booth.headline}</h1>
        {done ? (
          <div className="rounded-xl bg-emerald-500/15 p-4 text-sm text-emerald-700 dark:text-emerald-300">
            Checked in! Your personalized proof pack and follow-up Deal Room are on their way.
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              checkinMut.mutate();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="ev-email">Work email</Label>
              <Input id="ev-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ev-name">Name</Label>
              <Input id="ev-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ev-co">Company</Label>
              <Input id="ev-co" value={company} onChange={(e) => setCompany(e.target.value)} />
            </div>
            <Button className="w-full" type="submit" disabled={checkinMut.isPending}>
              Send Me the Live Proof Pack
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
