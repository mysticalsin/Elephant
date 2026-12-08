import { Check, Copy, Sparkles, Terminal, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useSettings } from '@/lib/portal';

const PROVIDER_LABEL: Record<string, string> = {
  'workers-ai': 'Workers AI',
  fake: 'Local provider',
};

const SELF_HOSTED_CLI_COMMAND =
  'ELEPHANT_AI_BASE_URL=http://127.0.0.1:11434/v1 ELEPHANT_AI_MODEL=llama3.3 npm run dev';

/** The AI provider is fixed by configuration: this tab only says which one is in use. */
export function AiTab() {
  const settings = useSettings();
  const [copiedCli, setCopiedCli] = useState(false);

  function handleCopyCli() {
    void navigator.clipboard?.writeText(SELF_HOSTED_CLI_COMMAND);
    setCopiedCli(true);
    toast.success({ title: 'Self-hosted CLI command copied' });
    window.setTimeout(() => setCopiedCli(false), 2000);
  }

  return (
    <section aria-labelledby="ai-title" className="grid gap-6">
      <div>
        <h2 id="ai-title" className="text-xl">
          AI provider
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The AI writes summaries and chapters, transcribes speech and reads on-screen text. Speech,
          on-screen text and a few frames from each video are sent to our AI provider when the video
          is prepared. The provider is set when Vision is deployed and cannot be changed here.
        </p>
      </div>
      {settings.isPending ? (
        <Skeleton className="h-20 w-full max-w-md rounded-3xl" />
      ) : settings.isError ? (
        <div role="alert">
          <EmptyState
            icon={TriangleAlert}
            title="The AI provider could not be loaded"
            description="Check your connection, then try again."
            action={
              <Button onClick={() => void settings.refetch()} loading={settings.isFetching}>
                Try again
              </Button>
            }
          />
        </div>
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
        </div>
      )}

      <div className="max-w-2xl space-y-3 rounded-3xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-2xl bg-muted text-heading">
              <Terminal className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-heading">Self-Hosted CLI (Optional)</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Elephant runs in the cloud automatically with zero local setup. If you self-host
                Elephant on your own machine, you can optionally point the CLI at a local
                OpenAI-compatible model endpoint:
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 shrink-0 px-2.5 text-xs"
            onClick={handleCopyCli}
          >
            {copiedCli ? (
              <>
                <Check className="size-3.5" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="size-3.5" aria-hidden="true" />
                Copy
              </>
            )}
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-2xl border border-border bg-background/70 px-3.5 py-2.5 font-mono text-xs text-foreground">
          <code>{SELF_HOSTED_CLI_COMMAND}</code>
        </pre>
      </div>
    </section>
  );
}
