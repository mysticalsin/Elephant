import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { ReleaseChannel, ReleaseVersion } from '@/lib/velocity';

/** Public Signed Software & Hardware Release Hub (/releases/:slug) (#42). */
export default function ReleasesPublicPage() {
  const { slug = '' } = useParams();
  const q = useQuery({
    queryKey: ['public-releases', slug],
    queryFn: () =>
      api<{
        channel: ReleaseChannel;
        versions: ReleaseVersion[];
        detectedOs: string;
        recommended: ReleaseVersion | null;
      }>(`/api/public/releases/${slug}`),
  });

  if (q.isLoading) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Loading Signed Release Hub…</div>;
  if (!q.data) return <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">Release channel not found.</div>;

  const { channel, versions, detectedOs, recommended } = q.data;
  const trackDownload = (id: string) => {
    void api(`/api/public/releases/versions/${id}/download`, { method: 'POST', body: {} });
  };

  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="rounded-3xl border border-border bg-card p-8 shadow-lg space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" /> Cryptographically Verified Releases · Detected OS: {detectedOs}
          </div>
          <h1 className="text-3xl font-semibold">{channel.productName}</h1>
          {channel.description && <p className="text-sm text-muted-foreground">{channel.description}</p>}

          {recommended && (
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase text-primary">Recommended for your system</div>
                  <div className="text-lg font-semibold">v{recommended.version} · {recommended.filename}</div>
                </div>
                <Button onClick={() => trackDownload(recommended.id)}>
                  <Download className="mr-2 h-4 w-4" /> Download Verified Build
                </Button>
              </div>
              <code className="block break-all rounded bg-background/80 p-2 text-xs">
                SHA-256: {recommended.sha256}
              </code>
            </div>
          )}
        </div>

        <div className="space-y-3">
          {versions.map((v) => (
            <div key={v.id} className="rounded-2xl border border-border bg-card p-5 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  v{v.version} — {v.filename} ({v.osTarget})
                </div>
                <Button variant="secondary" onClick={() => trackDownload(v.id)}>Download</Button>
              </div>
              <code className="block break-all text-xs text-muted-foreground">SHA-256: {v.sha256}</code>
              {v.changelogMd && <pre className="whitespace-pre-wrap text-xs text-muted-foreground">{v.changelogMd}</pre>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
