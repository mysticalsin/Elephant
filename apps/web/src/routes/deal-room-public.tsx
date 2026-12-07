import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Calculator,
  CheckCircle2,
  Download,
  FileText,
  Film,
  ListChecks,
  Lock,
  MessageSquare,
  Radio,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import type {
  DealRoomAnnotation,
  DealRoomMilestone,
  DealRoomRoiScenario,
  DealRoomSyncState,
} from '@/lib/deal-rooms';
import { formatBytes } from '@/lib/format';

interface PublicDealRoomResponse {
  locked: boolean;
  reason?: string;
  room: {
    id: string;
    slug?: string;
    title: string;
    accountName: string;
    welcomeMessage: string;
    requireNda: boolean;
    ndaTitle?: string;
    ndaBody?: string;
    ndaVersion: string;
    hasIntroVideo?: boolean;
    introVideoUrl?: string | null;
    introCaption?: string;
  };
  screeningUrl?: string | null;
  attachedVideos?: Array<{ id: string; title: string; summary: string | null }>;
  documentShareUrl?: string | null;
  attachedDocs?: Array<{
    id: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    officePreviewable: boolean;
  }>;
  landingSlug?: string | null;
  milestones?: DealRoomMilestone[];
  roiScenarios?: DealRoomRoiScenario[];
  annotations?: DealRoomAnnotation[];
  sync?: DealRoomSyncState | null;
}

/** Public Flagship Unified Digital Deal Room (/room/:token) (#11-#18). */
export default function DealRoomPublicPage() {
  const { token = '' } = useParams();
  const qc = useQueryClient();

  const [viewerEmail, setViewerEmail] = useState('');
  const [signerName, setSignerName] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const [coBrowseLive, setCoBrowseLive] = useState(false);

  // Ask-This-Room Concierge state (#13)
  const [question, setQuestion] = useState('');
  const [conciergeAnswer, setConciergeAnswer] = useState<{
    answer: string;
    citations: Array<{ title: string; locator: string; excerpt: string }>;
  } | null>(null);

  // Interactive ROI Calculator state (#16)
  const [roiName, setRoiName] = useState('Conservative Rollout');
  const [teamSize, setTeamSize] = useState(20);
  const [hourlyCost, setHourlyCost] = useState(80);
  const [hoursSaved, setHoursSaved] = useState(3);
  const [softwareCost, setSoftwareCost] = useState(48_000);
  const [implCost, setImplCost] = useState(12_000);

  // Threaded annotations state (#17)
  const [commentAuthor, setCommentAuthor] = useState('');
  const [commentAnchor, setCommentAnchor] = useState('Overview');
  const [commentBody, setCommentBody] = useState('');

  const roomQuery = useQuery({
    queryKey: ['public-room', token, viewerEmail],
    queryFn: () => {
      const qs = viewerEmail ? `?email=${encodeURIComponent(viewerEmail)}` : '';
      return api<PublicDealRoomResponse>(
        `/api/public/rooms/${encodeURIComponent(token)}${qs}`,
      );
    },
    refetchInterval: coBrowseLive ? 3000 : false,
  });

  const acceptNda = useMutation({
    mutationFn: () =>
      api(`/api/public/rooms/${encodeURIComponent(token)}/nda/accept`, {
        method: 'POST',
        body: { signerEmail: viewerEmail, signerName },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['public-room', token] }),
  });

  const toggleMilestone = useMutation({
    mutationFn: ({ id, status }: { id: string; status: DealRoomMilestone['status'] }) =>
      api(`/api/public/rooms/${encodeURIComponent(token)}/milestones/${id}`, {
        method: 'PATCH',
        body: { status },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['public-room', token] }),
  });

  const askRoom = useMutation({
    mutationFn: () =>
      api<{
        answered: boolean;
        answer: string;
        citations: Array<{ title: string; locator: string; excerpt: string }>;
      }>(`/api/public/rooms/${encodeURIComponent(token)}/ask`, {
        method: 'POST',
        body: { question, ...(viewerEmail ? { viewerEmail } : {}) },
      }),
    onSuccess: (res) => setConciergeAnswer(res),
  });

  const saveRoi = useMutation({
    mutationFn: () =>
      api(`/api/public/rooms/${encodeURIComponent(token)}/roi`, {
        method: 'POST',
        body: {
          name: roiName,
          ...(viewerEmail ? { authorEmail: viewerEmail } : {}),
          teamSize,
          hourlyCostUsd: hourlyCost,
          hoursSavedPerWeekPerPerson: hoursSaved,
          annualSoftwareCostUsd: softwareCost,
          implementationCostUsd: implCost,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['public-room', token] }),
  });

  const addAnnotation = useMutation({
    mutationFn: () =>
      api(`/api/public/rooms/${encodeURIComponent(token)}/annotations`, {
        method: 'POST',
        body: {
          targetKind: 'document',
          anchorLabel: commentAnchor,
          authorName: commentAuthor || signerName || 'Buyer',
          ...(viewerEmail ? { authorEmail: viewerEmail } : {}),
          body: commentBody,
        },
      }),
    onSuccess: () => {
      setCommentBody('');
      void qc.invalidateQueries({ queryKey: ['public-room', token] });
    },
  });

  const broadcastTab = (tab: string) => {
    setActiveTab(tab);
    if (coBrowseLive) {
      void api(`/api/public/rooms/${encodeURIComponent(token)}/sync`, {
        method: 'PUT',
        body: { hostEmail: viewerEmail, activeTab: tab },
      });
    }
  };

  const data = roomQuery.data;

  const [renewalEmail, setRenewalEmail] = useState('');
  const [renewalNote, setRenewalNote] = useState('');
  const [renewalSent, setRenewalSent] = useState(false);

  const requestRenewal = useMutation({
    mutationFn: () =>
      api('/api/public/access-renewals', {
        method: 'POST',
        body: {
          targetKind: 'deal_room',
          targetId: token,
          requesterEmail: renewalEmail.trim(),
          note: renewalNote.trim(),
        },
      }),
    onSuccess: () => setRenewalSent(true),
  });

  if (roomQuery.isLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center text-sm text-muted-foreground">
        Loading Elephant Deal Room…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6">
        <div className="rounded-2xl border border-border bg-card p-8 max-w-md w-full space-y-4">
          <div className="text-center space-y-1">
            <h1 className="text-xl font-semibold">Deal Room link expired</h1>
            <p className="text-sm text-muted-foreground">
              Request fresh access and your account team can extend this link in one click.
            </p>
          </div>
          {renewalSent ? (
            <div className="rounded-xl bg-emerald-500/15 p-3 text-center text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Renewal request sent — check your inbox for updated access.
            </div>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                requestRenewal.mutate();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="renew-email">Work email</Label>
                <Input
                  id="renew-email"
                  type="email"
                  required
                  placeholder="you@company.com"
                  value={renewalEmail}
                  onChange={(e) => setRenewalEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="renew-note">Note (optional)</Label>
                <Input
                  id="renew-note"
                  placeholder="Sharing with CFO / Security team"
                  value={renewalNote}
                  onChange={(e) => setRenewalNote(e.target.value)}
                />
              </div>
              <Button className="w-full" type="submit" disabled={requestRenewal.isPending}>
                Request Fresh Access
              </Button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // #18 Clickwrap NDA Gate
  if (data.locked) {
    return (
      <div className="min-h-dvh bg-background flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-xl rounded-3xl border border-border bg-card p-8 shadow-lg space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
              <Lock className="h-3.5 w-3.5" />
              Confidential Deal Room · {data.room.ndaVersion}
            </div>
            <h1 className="text-2xl font-semibold">{data.room.title}</h1>
            <p className="text-sm text-muted-foreground">Prepared for {data.room.accountName}</p>
          </div>
          <div className="rounded-2xl border border-border bg-muted/40 p-4 max-h-56 overflow-y-auto text-xs whitespace-pre-wrap leading-relaxed">
            <div className="font-semibold mb-2">{data.room.ndaTitle}</div>
            {data.room.ndaBody}
          </div>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              acceptNda.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="nda-name">Full name</Label>
                <Input
                  id="nda-name"
                  required
                  placeholder="Morgan Reid"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nda-email">Work email</Label>
                <Input
                  id="nda-email"
                  type="email"
                  required
                  placeholder="morgan@company.com"
                  value={viewerEmail}
                  onChange={(e) => setViewerEmail(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={acceptNda.isPending}>
              <ShieldCheck className="h-4 w-4" />
              Accept & Enter Deal Room
            </Button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-10 space-y-8">
        <header className="rounded-3xl border border-border bg-card p-8 flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
              <ShieldCheck className="h-3.5 w-3.5" />
              Elephant Digital Deal Room · {data.room.accountName}
            </div>
            <h1 className="text-3xl font-semibold tracking-tight">{data.room.title}</h1>
            {data.room.welcomeMessage && (
              <p className="text-sm text-muted-foreground">{data.room.welcomeMessage}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={coBrowseLive ? 'primary' : 'secondary'}
              onClick={() => setCoBrowseLive((v) => !v)}
            >
              <Radio className="h-3.5 w-3.5" />
              {coBrowseLive ? 'Watch Together: Live' : 'Watch Together'}
            </Button>
            {data.landingSlug && (
              <Link
                to={`/p/${data.landingSlug}`}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-medium hover:bg-muted"
              >
                Executive Microsite →
              </Link>
            )}
          </div>
        </header>

        {/* #14 Floating Async Rep Intro Video Bubble */}
        {data.room.hasIntroVideo && data.room.introVideoUrl && (
          <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-4 flex flex-wrap items-center gap-4">
            <video
              src={data.room.introVideoUrl}
              controls
              className="h-28 w-48 rounded-xl bg-black object-cover"
            />
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300 flex items-center gap-1.5">
                <Video className="h-3.5 w-3.5" />
                Personal Intro Walkthrough
              </div>
              <p className="text-sm text-muted-foreground">
                {data.room.introCaption || 'A quick welcome note recorded for your team.'}
              </p>
            </div>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={broadcastTab} className="space-y-6">
          <TabsList className="flex flex-wrap gap-1 h-auto p-1">
            <TabsTrigger value="overview" className="gap-1.5">
              <Film className="h-3.5 w-3.5" />
              Proof & Files
            </TabsTrigger>
            <TabsTrigger value="map" className="gap-1.5">
              <ListChecks className="h-3.5 w-3.5" />
              Mutual Action Plan ({(data.milestones ?? []).length})
            </TabsTrigger>
            <TabsTrigger value="roi" className="gap-1.5">
              <Calculator className="h-3.5 w-3.5" />
              ROI & CFO Case
            </TabsTrigger>
            <TabsTrigger value="concierge" className="gap-1.5">
              <Bot className="h-3.5 w-3.5" />
              Ask This Room
            </TabsTrigger>
            <TabsTrigger value="comments" className="gap-1.5">
              <MessageSquare className="h-3.5 w-3.5" />
              Comments ({(data.annotations ?? []).length})
            </TabsTrigger>
          </TabsList>

          {/* OVERVIEW: VIDEOS + DOCUMENTS (#11, #17) */}
          <TabsContent value="overview" className="grid gap-6 md:grid-cols-2">
            <section className="rounded-2xl border border-border bg-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold flex items-center gap-2">
                  <Film className="h-4 w-4 text-primary" />
                  Customer Proof Videos
                </h2>
                {data.screeningUrl && (
                  <Link to={data.screeningUrl} className="text-xs text-primary hover:underline">
                    Open Screening Room →
                  </Link>
                )}
              </div>
              {(data.attachedVideos ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No videos attached yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(data.attachedVideos ?? []).map((v) => (
                    <li key={v.id} className="rounded-xl bg-muted/40 p-3 text-sm font-medium">
                      {v.title}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-border bg-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" />
                  Attached Files & Installers
                </h2>
                {data.documentShareUrl && (
                  <Link to={data.documentShareUrl} className="text-xs text-primary hover:underline">
                    Download All →
                  </Link>
                )}
              </div>
              {(data.attachedDocs ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No files attached yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(data.attachedDocs ?? []).map((doc) => (
                    <li
                      key={doc.id}
                      className="rounded-xl bg-muted/40 p-3 flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="truncate font-medium">{doc.filename}</span>
                      <span className="text-xs text-muted-foreground shrink-0">
                        {formatBytes(doc.sizeBytes)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </TabsContent>

          {/* MUTUAL ACTION PLAN (#12) */}
          <TabsContent value="map" className="space-y-3">
            {(data.milestones ?? []).map((m) => (
              <div
                key={m.id}
                className="rounded-2xl border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <CheckCircle2
                    className={
                      m.status === 'done'
                        ? 'h-5 w-5 text-emerald-500'
                        : 'h-5 w-5 text-muted-foreground/40'
                    }
                  />
                  <div>
                    <div className="font-medium text-sm">{m.title}</div>
                    <div className="text-xs text-muted-foreground">
                      Owner: {m.ownerName || m.ownerSide}
                      {m.dueDate ? ` · Target ${m.dueDate}` : ''}
                    </div>
                  </div>
                </div>
                <select
                  aria-label={`Status for ${m.title}`}
                  value={m.status}
                  onChange={(e) =>
                    toggleMilestone.mutate({
                      id: m.id,
                      status: e.target.value as DealRoomMilestone['status'],
                    })
                  }
                  className="rounded-xl border border-input bg-background px-3 py-1.5 text-xs"
                >
                  <option value="todo">To do</option>
                  <option value="in_progress">In progress</option>
                  <option value="blocked">Blocked</option>
                  <option value="done">Done</option>
                </select>
              </div>
            ))}
          </TabsContent>

          {/* ROI CALCULATOR & CFO EXPORT (#16) */}
          <TabsContent value="roi" className="grid gap-6 lg:grid-cols-2">
            <form
              className="rounded-2xl border border-border bg-card p-6 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                saveRoi.mutate();
              }}
            >
              <h2 className="font-semibold">Model Your Business Case</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="roi-name">Scenario name</Label>
                  <Input
                    id="roi-name"
                    value={roiName}
                    onChange={(e) => setRoiName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="roi-team">Team size</Label>
                  <Input
                    id="roi-team"
                    type="number"
                    value={teamSize}
                    onChange={(e) => setTeamSize(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="roi-rate">Loaded $/hr</Label>
                  <Input
                    id="roi-rate"
                    type="number"
                    value={hourlyCost}
                    onChange={(e) => setHourlyCost(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="roi-hrs">Hours saved / wk / person</Label>
                  <Input
                    id="roi-hrs"
                    type="number"
                    step="0.5"
                    value={hoursSaved}
                    onChange={(e) => setHoursSaved(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="roi-sw">Annual software ($)</Label>
                  <Input
                    id="roi-sw"
                    type="number"
                    value={softwareCost}
                    onChange={(e) => setSoftwareCost(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="roi-impl">Onboarding / implementation ($)</Label>
                  <Input
                    id="roi-impl"
                    type="number"
                    value={implCost}
                    onChange={(e) => setImplCost(Number(e.target.value))}
                  />
                </div>
              </div>
              <Button type="submit" disabled={saveRoi.isPending}>
                Save Scenario & Unlock CFO Brief
              </Button>
            </form>

            <div className="space-y-4">
              {(data.roiScenarios ?? []).map((sc) => (
                <div key={sc.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{sc.name}</h3>
                    <a
                      href={`/api/public/rooms/${encodeURIComponent(token)}/roi/${sc.id}/cfo-brief`}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export CFO Brief
                    </a>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-muted/50 p-3">
                      <div className="text-lg font-semibold">
                        ${Math.round(sc.outputsJson.firstYearNetValueUsd).toLocaleString()}
                      </div>
                      <div className="text-[11px] text-muted-foreground">Year-1 Net Value</div>
                    </div>
                    <div className="rounded-xl bg-muted/50 p-3">
                      <div className="text-lg font-semibold">{sc.outputsJson.paybackMonths} mo</div>
                      <div className="text-[11px] text-muted-foreground">Payback</div>
                    </div>
                    <div className="rounded-xl bg-muted/50 p-3">
                      <div className="text-lg font-semibold">{sc.outputsJson.threeYearRoiPct}%</div>
                      <div className="text-[11px] text-muted-foreground">3-Yr ROI</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          {/* ASK THIS ROOM CONCIERGE (#13) */}
          <TabsContent value="concierge" className="space-y-4">
            <form
              className="rounded-2xl border border-border bg-card p-6 flex gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (question.trim()) askRoom.mutate();
              }}
            >
              <Input
                placeholder="Ask anything about the videos, files, timeline, or verified facts in this room…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <Button type="submit" disabled={askRoom.isPending}>
                <Bot className="h-4 w-4" />
                Ask
              </Button>
            </form>
            {conciergeAnswer && (
              <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
                <p className="text-sm whitespace-pre-wrap">{conciergeAnswer.answer}</p>
                {conciergeAnswer.citations.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-4">
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Grounded Citations
                    </div>
                    {conciergeAnswer.citations.map((c, idx) => (
                      <div key={idx} className="rounded-xl bg-muted/40 p-3 text-xs space-y-1">
                        <div className="font-medium">
                          {c.title} · <span className="text-primary">{c.locator}</span>
                        </div>
                        <p className="text-muted-foreground">{c.excerpt}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* THREADED COMMENTS (#17) */}
          <TabsContent value="comments" className="space-y-4">
            <form
              className="rounded-2xl border border-border bg-card p-5 grid gap-3 md:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (commentBody.trim()) addAnnotation.mutate();
              }}
            >
              <Input
                placeholder="Your name"
                value={commentAuthor}
                onChange={(e) => setCommentAuthor(e.target.value)}
              />
              <Input
                placeholder="Anchor (e.g. Page 3 or 01:40)"
                value={commentAnchor}
                onChange={(e) => setCommentAnchor(e.target.value)}
              />
              <Input
                placeholder="Add a question or note…"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
              />
              <Button type="submit" disabled={addAnnotation.isPending}>
                Post Comment
              </Button>
            </form>
            <div className="space-y-2">
              {(data.annotations ?? []).map((a) => (
                <div key={a.id} className="rounded-2xl border border-border bg-card p-4 space-y-1">
                  <div className="text-xs text-muted-foreground flex items-center gap-2">
                    <strong className="text-foreground">{a.authorName}</strong>
                    {a.anchorLabel && (
                      <span className="rounded bg-primary/10 px-2 py-0.5 text-primary font-medium">
                        {a.anchorLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-sm">{a.body}</p>
                </div>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
