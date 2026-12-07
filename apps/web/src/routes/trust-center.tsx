import { useQuery } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import type { TrustArtifact, TrustSubprocessor } from '@/lib/velocity';

/** Public Live Security & Trust Center (/trust) (#43). */
export default function TrustCenterPage() {
  const q = useQuery({
    queryKey: ['public-trust'],
    queryFn: () =>
      api<{
        posture: { residency: string; analyticsPolicy: string; encryption: string };
        artifacts: TrustArtifact[];
        subprocessors: TrustSubprocessor[];
      }>('/api/public/trust'),
  });

  return (
    <div className="min-h-dvh bg-background px-4 py-12">
      <div className="mx-auto max-w-4xl space-y-8">
        <div className="rounded-3xl border border-border bg-card p-8 shadow-lg space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" /> Live Security &amp; Trust Center
          </div>
          <h1 className="text-3xl font-semibold">Elephant Security, Privacy &amp; Compliance</h1>
          {q.data && (
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="font-semibold mb-1">Data Residency</div>
                <div className="text-muted-foreground">{q.data.posture.residency}</div>
              </div>
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="font-semibold mb-1">Privacy &amp; Telemetry</div>
                <div className="text-muted-foreground">{q.data.posture.analyticsPolicy}</div>
              </div>
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="font-semibold mb-1">Encryption</div>
                <div className="text-muted-foreground">{q.data.posture.encryption}</div>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
            <h2 className="text-lg font-semibold">Certifications &amp; Security Reports</h2>
            {!q.data?.artifacts.length ? (
              <p className="text-sm text-muted-foreground">SOC2 Type II, ISO 27001, GDPR DPA and penetration test reports are managed live here.</p>
            ) : (
              q.data.artifacts.map((a) => (
                <div key={a.id} className="rounded-xl border border-border p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{a.title}</span>
                    {a.ndaRequired && <span className="inline-flex items-center gap-1 text-amber-600"><Lock className="h-3 w-3" /> NDA-gated</span>}
                  </div>
                  <div className="text-muted-foreground">{a.summary}</div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
            <h2 className="text-lg font-semibold">Subprocessor Registry</h2>
            {!q.data?.subprocessors.length ? (
              <p className="text-sm text-muted-foreground">EU edge compute, encrypted database &amp; EU-jurisdiction object storage.</p>
            ) : (
              q.data.subprocessors.map((s) => (
                <div key={s.id} className="rounded-xl border border-border p-3 text-xs flex justify-between">
                  <div>
                    <div className="font-semibold">{s.name}</div>
                    <div className="text-muted-foreground">{s.purpose}</div>
                  </div>
                  <span className="font-medium">{s.region}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
