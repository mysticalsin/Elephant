import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { Rocket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { SandboxPreview } from '@/lib/growth';

/** Public Viral PLG 60-Second Deal Room Sandbox Cloner (/try) (#35). */
export default function SandboxTryPage() {
  const [params, setParams] = useSearchParams();
  const slug = params.get('slug') ?? '';
  const [companyName, setCompanyName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [prospectEmail, setProspectEmail] = useState('');

  const preview = useQuery({
    queryKey: ['sandbox', slug],
    enabled: Boolean(slug),
    queryFn: () => api<{ sandbox: SandboxPreview }>(`/api/public/growth/sandbox/${slug}`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      api<{ sandbox: SandboxPreview }>('/api/public/growth/sandbox', {
        method: 'POST',
        body: {
          companyName: companyName.trim(),
          sourceUrl: sourceUrl.trim(),
          ...(prospectEmail.trim() ? { prospectEmail: prospectEmail.trim() } : {}),
        },
      }),
    onSuccess: (res) => setParams({ slug: res.sandbox.slug }),
  });

  const spec = preview.data?.sandbox.generatedSpecJson;

  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="rounded-3xl border border-border bg-card p-8 shadow-lg space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            <Rocket className="h-3.5 w-3.5" />
            Powered by Elephant · 60-Second Deal Room Sandbox
          </div>
          <h1 className="text-2xl font-semibold">Clone an Executive Deal Room for your team</h1>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              createMut.mutate();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="sb-co">Your company name</Label>
              <Input id="sb-co" required placeholder="Acme Robotics" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="sb-url">Website URL (optional)</Label>
                <Input id="sb-url" placeholder="https://acme.com" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sb-em">Work email (optional)</Label>
                <Input id="sb-em" type="email" placeholder="you@acme.com" value={prospectEmail} onChange={(e) => setProspectEmail(e.target.value)} />
              </div>
            </div>
            <Button type="submit" disabled={!companyName.trim() || createMut.isPending}>
              Generate Live Sandbox Room
            </Button>
          </form>
        </div>

        {preview.data && spec && (
          <div className="rounded-3xl border border-primary/30 bg-card p-8 space-y-4">
            <h2 className="text-xl font-semibold">{spec.headline}</h2>
            <p className="text-sm text-muted-foreground">{spec.subheadline}</p>
            <ul className="space-y-2 text-sm">
              {(spec.suggestedMilestones ?? []).map((m, i) => (
                <li key={i} className="rounded-lg bg-muted/60 px-3 py-2">
                  {i + 1}. {m}
                </li>
              ))}
            </ul>
            <div className="text-xs text-muted-foreground">{spec.poweredByBadge}</div>
          </div>
        )}
      </div>
    </div>
  );
}
