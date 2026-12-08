import { ArrowRight, Globe, MonitorPlay, Plus, Upload } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/auth';
import { useVideoList } from '@/lib/library';
import { VisionLibraryView } from './home';

/** Dedicated Elephant Video Library page, always reachable at `/library`. */
export default function LibraryPage() {
  const { pathname } = useLocation();
  const me = useMe();
  const sections = me.data?.sections ?? [];
  const libraryEnabled = sections.includes('videos');
  const canUpload = sections.includes('platform.admin') || me.data?.role === 'admin';
  const latest = useVideoList({ limit: 1 }, libraryEnabled);
  const featured = latest.data?.items[0];
  const showWorkflowGuide =
    pathname.startsWith('/library') && libraryEnabled && latest.isSuccess && !featured;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Videos"
        description="Upload customer proof reels, product demos, and walkthroughs to embed in Rain landing pages and tracked screenings."
        actions={
          canUpload ? (
            <Button asChild>
              <Link to="/admin/upload">
                <Plus aria-hidden="true" />
                Upload video
              </Link>
            </Button>
          ) : undefined
        }
      />

      <VisionLibraryView />

      {showWorkflowGuide ? (
        <section
          aria-label="Video proof workflow"
          className="grid gap-3 pt-1"
        >
          <p className="px-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            From upload to buyer proof
          </p>
          <div className="grid gap-3.5 md:grid-cols-3">
            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
              <div className="grid gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex size-9 items-center justify-center rounded-xl bg-averse text-pousse">
                    <Upload className="size-4" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-bruine px-2.5 py-0.5 font-mono text-[10px] font-semibold text-averse dark:bg-muted dark:text-foreground">
                    Step 1
                  </span>
                </div>
                <h2 className="font-display text-base font-semibold text-heading">
                  1. Upload or record video
                </h2>
                <p className="text-xs leading-relaxed text-ardoise dark:text-muted-foreground">
                  Publish customer stories, product walkthroughs, or executive clips into your
                  central video vault.
                </p>
              </div>
              {canUpload ? (
                <Link
                  to="/admin/upload"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-link hover:underline"
                >
                  <span>Upload video</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <span className="text-xs text-ardoise dark:text-muted-foreground">
                  Published by workspace admins
                </span>
              )}
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
              <div className="grid gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex size-9 items-center justify-center rounded-xl bg-pousse-soft text-averse">
                    <MonitorPlay className="size-4" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-bruine px-2.5 py-0.5 font-mono text-[10px] font-semibold text-averse dark:bg-muted dark:text-foreground">
                    Step 2
                  </span>
                </div>
                <h2 className="font-display text-base font-semibold text-heading">
                  2. Send tracked Screening
                </h2>
                <p className="text-xs leading-relaxed text-ardoise dark:text-muted-foreground">
                  Assemble a private buyer reel with watch-time analytics, email gating, and
                  direct viewer Q&amp;A.
                </p>
              </div>
              <Link
                to="/screenings"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-link hover:underline"
              >
                <span>Open Screenings</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
              <div className="grid gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex size-9 items-center justify-center rounded-xl bg-eclaircie-soft text-averse">
                    <Globe className="size-4" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-bruine px-2.5 py-0.5 font-mono text-[10px] font-semibold text-averse dark:bg-muted dark:text-foreground">
                    Step 3
                  </span>
                </div>
                <h2 className="font-display text-base font-semibold text-heading">
                  3. Embed in Landing Page
                </h2>
                <p className="text-xs leading-relaxed text-ardoise dark:text-muted-foreground">
                  Drop your published proof reels straight into personalized Rain buyer rooms and
                  outbound campaigns.
                </p>
              </div>
              <Link
                to="/landings"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-link hover:underline"
              >
                <span>Open Landing Pages</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

