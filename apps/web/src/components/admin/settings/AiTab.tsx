import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useSettings } from '@/lib/portal';
import { DemoAiBanner } from '@/components/admin/DemoAiBanner';

const PROVIDER_LABEL: Record<string, string> = {
  'workers-ai': 'Workers AI (demo)',
  fake: 'Test provider',
};

/** The AI provider is fixed by configuration: this tab only says which one is in use. */
export function AiTab() {
  const settings = useSettings();
  return (
    <section aria-labelledby="ai-title" className="grid gap-6">
      <div>
        <h2 id="ai-title" className="text-xl">
          AI provider
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The AI writes summaries and chapters, transcribes speech and reads on-screen text. It is
          set when Vision is deployed and cannot be changed here.
        </p>
      </div>
      <DemoAiBanner />
      {settings.isPending ? (
        <Skeleton className="h-20 w-full max-w-md rounded-3xl" />
      ) : settings.isError ? (
        <p role="alert" className="text-sm text-danger">
          {settings.error.message}
        </p>
      ) : (
        <div className="flex max-w-md items-center gap-4 rounded-3xl border border-border bg-card p-6">
          <span className="inline-flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <Sparkles className="size-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm text-muted-foreground">In use</p>
            <p className="text-base font-medium text-heading">
              {PROVIDER_LABEL[settings.data.aiProvider] ?? settings.data.aiProvider}
            </p>
          </div>
          {settings.data.demoAiBanner ? <Badge tone="warning">Demo</Badge> : null}
        </div>
      )}
    </section>
  );
}
