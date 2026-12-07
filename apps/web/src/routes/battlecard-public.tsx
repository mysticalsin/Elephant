import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, MessageSquareQuote, ShieldCheck, Swords } from 'lucide-react';
import { useParams } from 'react-router';
import { api } from '@/lib/api';

interface PublicBattlecard {
  id: string;
  slug: string;
  competitorName: string;
  title: string;
  summary: string;
  differentiators: Array<{
    dimension: string;
    ours: string;
    theirs: string;
    proofQuote?: string;
  }>;
  objections: Array<{
    objection: string;
    response: string;
  }>;
  views: number;
}

/** Public Competitive Battlecard & Objection Micro-Page (/vs/:slug) (#10). */
export default function BattlecardPublicPage() {
  const { slug = '' } = useParams();
  const query = useQuery({
    queryKey: ['public-gtm', 'battlecard', slug],
    queryFn: () =>
      api<{ battlecard: PublicBattlecard }>(`/api/public/gtm/battlecards/${slug}`),
  });

  const card = query.data?.battlecard;

  return (
    <div className="min-h-dvh bg-background text-foreground px-6 py-12">
      <div className="mx-auto max-w-5xl space-y-10">
        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading comparison…</p>
        ) : !card ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center space-y-2">
            <h1 className="text-xl font-semibold">Comparison not found</h1>
            <p className="text-sm text-muted-foreground">
              This battlecard is either private or no longer available.
            </p>
          </div>
        ) : (
          <>
            <header className="rounded-3xl border border-border bg-card p-8 space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                <Swords className="h-3.5 w-3.5" />
                Side-by-Side Comparison · vs {card.competitorName}
              </div>
              <h1 className="text-3xl font-semibold tracking-tight">{card.title}</h1>
              {card.summary && <p className="text-base text-muted-foreground">{card.summary}</p>}
            </header>

            {card.differentiators.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-lg font-semibold">Key Differentiators</h2>
                <div className="overflow-hidden rounded-2xl border border-border bg-card">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border bg-muted/40">
                      <tr>
                        <th className="px-4 py-3 font-medium">Dimension</th>
                        <th className="px-4 py-3 font-medium text-emerald-700 dark:text-emerald-400">
                          Elephant
                        </th>
                        <th className="px-4 py-3 font-medium text-muted-foreground">
                          {card.competitorName}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {card.differentiators.map((diff, i) => (
                        <tr key={i}>
                          <td className="px-4 py-3 font-medium align-top">{diff.dimension}</td>
                          <td className="px-4 py-3 align-top">
                            <div className="flex items-start gap-2">
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                              <div>
                                <div>{diff.ours}</div>
                                {diff.proofQuote && (
                                  <blockquote className="mt-1.5 border-l-2 border-primary/40 pl-2.5 text-xs italic text-muted-foreground">
                                    “{diff.proofQuote}”
                                  </blockquote>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground align-top">
                            {diff.theirs}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {card.objections.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <MessageSquareQuote className="h-5 w-5 text-primary" />
                  Common Questions & Evidence-Backed Answers
                </h2>
                <div className="grid gap-4 md:grid-cols-2">
                  {card.objections.map((obj, i) => (
                    <div
                      key={i}
                      className="rounded-2xl border border-border bg-card p-5 space-y-2"
                    >
                      <h3 className="font-medium text-sm">“{obj.objection}”</h3>
                      <p className="text-sm text-muted-foreground">{obj.response}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <footer className="flex items-center justify-between text-xs text-muted-foreground border-t border-border pt-6">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Verified by Elephant Proof Graph
              </span>
              <span>{card.views} comparison views</span>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
