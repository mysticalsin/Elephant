import { hasSection } from '@vision/core';
import {
  ArrowRight,
  Building2,
  Film,
  Globe,
  MonitorPlay,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { canOpenScreenings } from '@/components/shell/nav';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/auth';
import { formatNumber } from '@/lib/format';
import { useLibraryRails, useVideoList } from '@/lib/library';
import { VisionLibraryView } from './home';

/** Dedicated Elephant Video Library page, always reachable at `/library`. */
export default function LibraryPage() {
  const { pathname } = useLocation();
  const me = useMe();
  const sections = me.data?.sections ?? [];
  const libraryEnabled = sections.includes('videos');
  const canUpload = sections.includes('platform.admin') || me.data?.role === 'admin';
  const canShare = canOpenScreenings(sections);
  const canClaude = hasSection(sections, 'gtm.agent');
  const latest = useVideoList({ limit: 1 }, libraryEnabled);
  const rails = useLibraryRails(libraryEnabled);
  const featured = latest.data?.items[0];
  const showWorkflowGuide =
    pathname.startsWith('/library') && libraryEnabled && latest.isSuccess && !featured;

  const uniqueVideoIds = new Set<string>();
  if (featured) uniqueVideoIds.add(featured.id);
  if (rails.data) {
    for (const v of rails.data.latest) uniqueVideoIds.add(v.id);
    for (const v of rails.data.customers) uniqueVideoIds.add(v.id);
    for (const v of rails.data.anonymised) uniqueVideoIds.add(v.id);
    for (const line of rails.data.serviceLines) {
      for (const v of line.items) uniqueVideoIds.add(v.id);
    }
  }

  const publishedCount = uniqueVideoIds.size;
  const customerCount = rails.data?.customers.length ?? 0;
  const anonymisedCount = rails.data?.anonymised.length ?? 0;
  const serviceLineCount = rails.data?.serviceLines.length ?? 0;
  const statsPending = libraryEnabled && (latest.isPending || rails.isPending);

  return (
    <>
      <PageHeader
        title="Videos"
        description="Upload customer proof reels, product demos, and walkthroughs to embed in Rain landing pages and tracked screenings."
        actions={
          canUpload || canClaude ? (
            <div className="flex flex-wrap items-center gap-2">
              {canClaude ? (
                <Button asChild variant={canUpload ? 'secondary' : 'primary'}>
                  <Link to="/claude?tab=video">
                    <Sparkles aria-hidden="true" />
                    Generate with Claude
                  </Link>
                </Button>
              ) : null}
              {canUpload ? (
                <Button asChild>
                  <Link to="/admin/upload">
                    <Plus aria-hidden="true" />
                    Upload video
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />

      <div className="grid gap-6">
        {libraryEnabled ? (
          <section aria-label="Library overview" className="studio-stats">
            <div className="studio-stat">
              <span className="studio-stat-k">
                <Film className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Published videos
              </span>
              <span className="studio-stat-v">
                {statsPending ? '...' : formatNumber(publishedCount)}
              </span>
              <span className="studio-stat-d">
                {serviceLineCount > 0
                  ? `${formatNumber(serviceLineCount)} service ${serviceLineCount === 1 ? 'line' : 'lines'}`
                  : 'Ready in library vault'}
              </span>
            </div>

            <Link to="/customers" className="studio-stat text-foreground no-underline">
              <span className="studio-stat-k">
                <Building2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Customer reels
              </span>
              <span className="studio-stat-v">
                {statsPending ? '...' : formatNumber(customerCount)}
              </span>
              <span className="studio-stat-d">Named customer proof</span>
            </Link>

            <Link to="/anonymised" className="studio-stat text-foreground no-underline">
              <span className="studio-stat-k">
                <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Anonymised cuts
              </span>
              <span className="studio-stat-v">
                {statsPending ? '...' : formatNumber(anonymisedCount)}
              </span>
              <span className="studio-stat-d">Cleared for cold outreach</span>
            </Link>

            <div className="studio-stat">
              <span className="studio-stat-k">
                <MonitorPlay className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Quick actions
              </span>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                {canUpload ? (
                  <Button asChild size="sm">
                    <Link to="/admin/upload">
                      <Upload aria-hidden="true" />
                      Upload
                    </Link>
                  </Button>
                ) : null}
                {canClaude ? (
                  <Button asChild size="sm" variant={canUpload ? 'secondary' : 'primary'}>
                    <Link to="/claude?tab=video">
                      <Sparkles aria-hidden="true" />
                      Generate with Claude
                    </Link>
                  </Button>
                ) : null}
                {canShare ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link to="/screenings/new">
                      <Plus aria-hidden="true" />
                      New screening
                    </Link>
                  </Button>
                ) : null}
                {!canUpload && !canClaude && !canShare ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link to="/search">
                      <Search aria-hidden="true" />
                      Search library
                    </Link>
                  </Button>
                ) : null}
              </div>
              <span className="studio-stat-d">Publish or share buyer reels</span>
            </div>
          </section>
        ) : null}

        <VisionLibraryView />

        {showWorkflowGuide ? (
          <section aria-label="Video proof workflow" className="grid gap-3 pt-1">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              From upload to buyer proof
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="studio-panel flex flex-col justify-between gap-4 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong">
                <div className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                      01
                    </span>
                    <span className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-heading">
                      <Upload className="size-3.5" aria-hidden="true" />
                    </span>
                  </div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-heading">
                    Upload or record video
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Publish customer stories, product walkthroughs, or executive clips into your
                    central video vault.
                  </p>
                </div>
                <div className="border-t border-divider pt-3">
                  {canUpload ? (
                    <Link
                      to="/admin/upload"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-link no-underline hover:underline"
                    >
                      <span>Upload video</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      Published by workspace admins
                    </span>
                  )}
                </div>
              </div>

              <div className="studio-panel flex flex-col justify-between gap-4 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong">
                <div className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                      02
                    </span>
                    <span className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-heading">
                      <MonitorPlay className="size-3.5" aria-hidden="true" />
                    </span>
                  </div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-heading">
                    Send tracked screening
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Assemble a private buyer reel with watch-time analytics, email gating, and
                    direct viewer Q&amp;A.
                  </p>
                </div>
                <div className="border-t border-divider pt-3">
                  <Link
                    to="/screenings"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-link no-underline hover:underline"
                  >
                    <span>Open Screenings</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="studio-panel flex flex-col justify-between gap-4 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong">
                <div className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                      03
                    </span>
                    <span className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-heading">
                      <Globe className="size-3.5" aria-hidden="true" />
                    </span>
                  </div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-heading">
                    Embed in landing page
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Drop your published proof reels straight into personalized Rain buyer rooms and
                    outbound campaigns.
                  </p>
                </div>
                <div className="border-t border-divider pt-3">
                  <Link
                    to="/landings"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-link no-underline hover:underline"
                  >
                    <span>Open Landing Pages</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
