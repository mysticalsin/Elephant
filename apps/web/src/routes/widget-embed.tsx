import { useQuery } from '@tanstack/react-query';
import { Film, ShieldCheck } from 'lucide-react';
import { useParams, useSearchParams } from 'react-router';
import { api } from '@/lib/api';

interface WidgetPayload {
  widget: {
    id: string;
    name: string;
    kind: string;
    theme: string;
    accentColor: string;
  };
  stories: Array<{
    id: string;
    title: string;
    summary: string | null;
    durationSeconds: number | null;
    sector: string;
    customer: string;
  }>;
}

/** Sandboxed iframe-embeddable Proof Widget (/embed/:id) (#9). */
export default function WidgetEmbedPage() {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const theme = search.get('theme') ?? 'auto';

  const query = useQuery({
    queryKey: ['public-gtm', 'widget', id],
    queryFn: () => api<WidgetPayload>(`/api/public/gtm/widgets/${id}`),
  });

  const data = query.data;
  const isDark = theme === 'dark';

  return (
    <div
      className={
        isDark
          ? 'min-h-dvh bg-zinc-950 text-zinc-100 p-5'
          : 'min-h-dvh bg-white text-zinc-900 p-5'
      }
    >
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-indigo-500" />
            {data?.widget.name ?? 'Verified Customer Proof'}
          </div>
          <span className="text-[11px] opacity-65">Powered by Elephant</span>
        </div>

        {query.isLoading ? (
          <p className="text-xs opacity-60">Loading verified stories…</p>
        ) : !data ? (
          <p className="text-xs opacity-60">Widget unavailable.</p>
        ) : data.stories.length === 0 ? (
          <p className="text-xs opacity-60">No published stories selected yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.stories.map((story) => (
              <div
                key={story.id}
                className={
                  isDark
                    ? 'rounded-2xl border border-zinc-800 bg-zinc-900/90 p-4 space-y-2'
                    : 'rounded-2xl border border-zinc-200 bg-zinc-50 p-4 space-y-2'
                }
              >
                <div className="flex items-center justify-between text-xs opacity-70">
                  <span>{story.sector}</span>
                  <span>{story.customer}</span>
                </div>
                <h2 className="text-sm font-semibold flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                  {story.title}
                </h2>
                {story.summary && <p className="text-xs opacity-80 line-clamp-3">{story.summary}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
