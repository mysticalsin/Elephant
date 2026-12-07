import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  FileSpreadsheet,
  Film,
  Globe,
  Mic,
  Newspaper,
  Scissors,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import {
  createClip,
  createPressKit,
  createProofClaim,
  createRedactionTrack,
  createStoryReel,
  getFactoryOverview,
  ingestCall,
  localizeAsset,
  resolveContradiction,
  runRedTeam,
  solveRfp,
  type RedTeamReport,
} from '@/lib/factory';

type Tab = 'clips' | 'press' | 'proof' | 'rfp' | 'calls' | 'localize';

export default function ContentFactoryPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('clips');
  const { data, isLoading } = useQuery({ queryKey: ['factory-overview'], queryFn: getFactoryOverview });
  const refresh = () => qc.invalidateQueries({ queryKey: ['factory-overview'] });

  // #5 Clip + #33 Smart Reel
  const [clipTitle, setClipTitle] = useState('');
  const [clipAspect, setClipAspect] = useState<'9:16' | '1:1' | '16:9'>('9:16');
  const [clipCustomer, setClipCustomer] = useState('');
  const [clipText, setClipText] = useState('');
  const [reelTitle, setReelTitle] = useState('');
  const [reelPersona, setReelPersona] = useState('CFO');

  // #6 Press Kit
  const [pkTitle, setPkTitle] = useState('');
  const [pkCustomer, setPkCustomer] = useState('');
  const [pkChallenge, setPkChallenge] = useState('');
  const [pkSolution, setPkSolution] = useState('');
  const [pkQuote, setPkQuote] = useState('');

  // #26 Proof Graph + #32 Contradictions
  const [claimKey, setClaimKey] = useState('uptime_sla');
  const [claimVal, setClaimVal] = useState('99.9');
  const [claimUnit, setClaimUnit] = useState('%');
  const [claimText, setClaimText] = useState('');

  // #29 RFP Solver + #30 Council Red-Team
  const [rfpTitle, setRfpTitle] = useState('');
  const [rfpAccount, setRfpAccount] = useState('');
  const [rfpCsv, setRfpCsv] = useState('Category,Question\nSecurity,Do you support SOC2 Type II and EU residency?');
  const [rtProposal, setRtProposal] = useState('');
  const [redTeamReport, setRedTeamReport] = useState<RedTeamReport | null>(null);

  // #31 Call Ingest
  const [callProvider, setCallProvider] = useState<'gong' | 'zoom' | 'teams' | 'meet' | 'manual'>('gong');
  const [callTitle, setCallTitle] = useState('');
  const [callTranscript, setCallTranscript] = useState('');

  // #27 Localization + #28 Auto-Redaction
  const [locLocale, setLocLocale] = useState<'en' | 'fr' | 'de' | 'es' | 'ja'>('fr');
  const [locTitle, setLocTitle] = useState('');
  const [locSummary, setLocSummary] = useState('');
  const [redTitle, setRedTitle] = useState('');
  const [redText, setRedText] = useState('cfo@client.com');

  const clipMut = useMutation({
    mutationFn: () =>
      createClip({
        title: clipTitle.trim(),
        aspectRatio: clipAspect,
        startMs: 0,
        endMs: 25_000,
        customerName: clipCustomer.trim(),
        transcriptText: clipText.trim(),
      }),
    onSuccess: () => {
      setClipTitle('');
      setClipText('');
      toast({ title: 'Clip atomized with captions & LinkedIn post' });
      void refresh();
    },
  });

  const reelMut = useMutation({
    mutationFn: () =>
      createStoryReel({
        title: reelTitle.trim(),
        persona: reelPersona.trim(),
        segments: [
          { videoId: 'v1', videoTitle: 'ROI Walkthrough', chapterTitle: 'Executive Summary', startMs: 0, endMs: 18_000 },
          { videoId: 'v2', videoTitle: 'Security Architecture', chapterTitle: 'EU Residency & SOC2', startMs: 5_000, endMs: 30_000 },
        ],
      }),
    onSuccess: () => {
      setReelTitle('');
      toast({ title: 'Smart Reel stitched' });
      void refresh();
    },
  });

  const pkMut = useMutation({
    mutationFn: () =>
      createPressKit({
        title: pkTitle.trim(),
        customerName: pkCustomer.trim(),
        industry: 'Enterprise',
        challenge: pkChallenge.trim(),
        solution: pkSolution.trim(),
        metrics: ['84% faster workflow', '3-week payback'],
        quote: pkQuote.trim(),
      }),
    onSuccess: () => {
      setPkTitle('');
      toast({ title: 'Case Study & Press Kit generated' });
      void refresh();
    },
  });

  const claimMut = useMutation({
    mutationFn: () =>
      createProofClaim({
        claimText: claimText.trim(),
        metricKey: claimKey.trim(),
        metricValue: claimVal.trim(),
        metricUnit: claimUnit.trim(),
      }),
    onSuccess: (res) => {
      setClaimText('');
      toast({
        title: res.newContradictions.length
          ? `Claim saved — ${res.newContradictions.length} contradiction detected`
          : 'Proof claim added to Living Proof Graph',
      });
      void refresh();
    },
  });

  const resolveMut = useMutation({
    mutationFn: ({ id, winningClaimId }: { id: string; winningClaimId: string }) =>
      resolveContradiction(id, { decision: 'resolved', winningClaimId }),
    onSuccess: () => {
      toast({ title: 'Contradiction resolved & linked assets flagged for refresh' });
      void refresh();
    },
  });

  const rfpMut = useMutation({
    mutationFn: () =>
      solveRfp({
        title: rfpTitle.trim(),
        accountName: rfpAccount.trim(),
        framework: 'rfp',
        csvText: rfpCsv,
      }),
    onSuccess: (res) => {
      setRedTeamReport(res.redTeam);
      toast({ title: `Solved ${res.questionnaire.answeredRows}/${res.questionnaire.totalRows} RFP rows` });
      void refresh();
    },
  });

  const rtMut = useMutation({
    mutationFn: () => runRedTeam({ accountName: rfpAccount.trim() || 'Target Enterprise', proposalText: rtProposal }),
    onSuccess: (res) => {
      setRedTeamReport(res.report);
      toast({ title: `Council Red-Team readiness: ${res.report.overallReadiness}/100` });
    },
  });

  const callMut = useMutation({
    mutationFn: () =>
      ingestCall({
        provider: callProvider,
        title: callTitle.trim(),
        accountName: rfpAccount.trim(),
        transcriptText: callTranscript.trim(),
      }),
    onSuccess: () => {
      setCallTitle('');
      setCallTranscript('');
      toast({ title: 'Sales call ingested into Proof & Objections' });
      void refresh();
    },
  });

  const locMut = useMutation({
    mutationFn: () =>
      localizeAsset({
        sourceKind: 'deal_room',
        sourceId: 'room-primary',
        locale: locLocale,
        title: locTitle.trim(),
        summary: locSummary.trim(),
      }),
    onSuccess: () => {
      setLocTitle('');
      toast({ title: `Localized & dubbing manifest generated (${locLocale.toUpperCase()})` });
      void refresh();
    },
  });

  const redMut = useMutation({
    mutationFn: () =>
      createRedactionTrack({
        title: redTitle.trim(),
        detections: [{ text: redText.trim(), source: 'screen', startMs: 2000, endMs: 6000 }],
      }),
    onSuccess: () => {
      setRedTitle('');
      toast({ title: 'PII blur-box & FFmpeg redaction track created' });
      void refresh();
    },
  });

  const tabs: Array<{ id: Tab; label: string; icon: typeof Sparkles }> = [
    { id: 'clips', label: 'Clip Atomizer & Reels', icon: Scissors },
    { id: 'press', label: 'Press Kit Builder', icon: Newspaper },
    { id: 'proof', label: 'Proof Graph & Contradictions', icon: AlertTriangle },
    { id: 'rfp', label: 'RFP Solver & Red-Team', icon: FileSpreadsheet },
    { id: 'calls', label: 'Call Ingest', icon: Mic },
    { id: 'localize', label: 'Localization & Auto-Blur', icon: Globe },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Content factory"
        description="Atomize clips with captions & LinkedIn posts, generate case study press kits, govern your Living Proof Graph, solve RFPs with Council Red-Team critique, ingest sales calls, and localize or auto-redact media."
      />

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {isLoading && <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading Content Factory…</div>}

      {!isLoading && tab === 'clips' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold">Social & Ad Clip Atomizer (#5)</h2>
            <div className="space-y-1">
              <Label htmlFor="clip-t">Clip Title</Label>
              <Input id="clip-t" placeholder="84% faster invoice close" value={clipTitle} onChange={(e) => setClipTitle(e.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>Aspect Ratio</span>
                <select
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  value={clipAspect}
                  onChange={(e) => setClipAspect(e.target.value as '9:16' | '1:1' | '16:9')}
                >
                  <option value="9:16">9:16 Vertical (LinkedIn / Shorts / Reels)</option>
                  <option value="1:1">1:1 Square Feed</option>
                  <option value="16:9">16:9 Widescreen</option>
                </select>
              </label>
              <div className="space-y-1">
                <Label htmlFor="clip-c">Customer</Label>
                <Input id="clip-c" placeholder="Northwind Freight" value={clipCustomer} onChange={(e) => setClipCustomer(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="clip-txt">Transcript Excerpt</Label>
              <textarea
                id="clip-txt"
                rows={3}
                className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                placeholder="Paste verified quote or transcript snippet…"
                value={clipText}
                onChange={(e) => setClipText(e.target.value)}
              />
            </div>
            <Button disabled={!clipTitle.trim() || clipMut.isPending} onClick={() => clipMut.mutate()}>
              Atomize Clip + LinkedIn Copy
            </Button>

            {data?.clips.map((c) => (
              <div key={c.id} className="rounded-lg border border-border p-3 text-xs space-y-1">
                <div className="font-semibold">{c.title} · {c.aspectRatio} · {c.hookFormula}</div>
                <pre className="whitespace-pre-wrap text-muted-foreground">{c.linkedinPost}</pre>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-primary" />
              <h2 className="text-base font-semibold">Dynamic Story Remixing — Smart Reels (#33)</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="reel-t">Smart Reel Title</Label>
                <Input id="reel-t" placeholder="CFO FinServ Executive Reel" value={reelTitle} onChange={(e) => setReelTitle(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="reel-p">Target Persona</Label>
                <Input id="reel-p" value={reelPersona} onChange={(e) => setReelPersona(e.target.value)} />
              </div>
            </div>
            <Button disabled={!reelTitle.trim() || reelMut.isPending} onClick={() => reelMut.mutate()}>
              Build Multi-Chapter Smart Reel
            </Button>
            {data?.storyReels.map((r) => (
              <div key={r.id} className="rounded-lg border border-border p-3 text-xs space-y-1">
                <div className="font-semibold">{r.title} ({r.persona}) · {Math.round(r.totalDurationMs / 1000)}s</div>
                <div className="text-muted-foreground">Slug: /reels/{r.slug} · {r.segmentsJson.length} stitched chapters</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'press' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">AI Case Study & Press Kit Builder (#6)</h2>
            <Input placeholder="Case study headline" value={pkTitle} onChange={(e) => setPkTitle(e.target.value)} />
            <Input placeholder="Customer name" value={pkCustomer} onChange={(e) => setPkCustomer(e.target.value)} />
            <Input placeholder="Core challenge" value={pkChallenge} onChange={(e) => setPkChallenge(e.target.value)} />
            <Input placeholder="Solution deployed" value={pkSolution} onChange={(e) => setPkSolution(e.target.value)} />
            <Input placeholder="Direct customer quote" value={pkQuote} onChange={(e) => setPkQuote(e.target.value)} />
            <Button disabled={!pkTitle.trim() || !pkCustomer.trim() || pkMut.isPending} onClick={() => pkMut.mutate()}>
              Generate 4-Format Press Kit
            </Button>
          </div>
          <div className="space-y-3">
            {data?.pressKits.map((k) => (
              <div key={k.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                <div className="text-sm font-semibold">{k.title} — {k.customerName}</div>
                <div className="text-muted-foreground">
                  Includes: 2-page Markdown Brief · {k.carouselSlidesJson.length}-Slide LinkedIn Carousel · {k.coldEmailsJson.length}-Step Cold Email Sequence · Battlecard
                </div>
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-muted/60 p-2">{k.briefMarkdown}</pre>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'proof' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Living Proof Graph (#26)</h2>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input placeholder="Metric key (e.g. uptime_sla)" value={claimKey} onChange={(e) => setClaimKey(e.target.value)} />
              <Input placeholder="Value (e.g. 99.9)" value={claimVal} onChange={(e) => setClaimVal(e.target.value)} />
              <Input placeholder="Unit (%)" value={claimUnit} onChange={(e) => setClaimUnit(e.target.value)} />
            </div>
            <Input placeholder="Claim statement" value={claimText} onChange={(e) => setClaimText(e.target.value)} />
            <Button disabled={!claimText.trim() || claimMut.isPending} onClick={() => claimMut.mutate()}>
              Register Proof Claim & Check Conflicts
            </Button>
            {data?.proofClaims.map((cl) => (
              <div key={cl.id} className="rounded-lg border border-border p-3 text-xs flex justify-between gap-2">
                <div>
                  <div className="font-semibold">{cl.metricKey}: {cl.metricValue}{cl.metricUnit}</div>
                  <div className="text-muted-foreground">{cl.claimText}</div>
                </div>
                <span className="uppercase text-[11px] font-medium text-muted-foreground">{cl.status}</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Automated Contradiction Detector (#32)</h2>
            {!data?.contradictions.length ? (
              <p className="text-sm text-muted-foreground">Zero open contradictions across your Proof Graph.</p>
            ) : (
              data.contradictions.map((c) => (
                <div key={c.id} className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs space-y-2">
                  <div className="font-semibold">{c.metricKey} ({c.severity}) — {c.status}</div>
                  <div>{c.summary}</div>
                  {c.status === 'open' && (
                    <Button variant="secondary" onClick={() => resolveMut.mutate({ id: c.id, winningClaimId: c.claimAId })}>
                      Keep Newer Claim & Flag Stale Rooms
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {!isLoading && tab === 'rfp' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Autonomous RFP & Security Questionnaire Solver (#29)</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="RFP Title" value={rfpTitle} onChange={(e) => setRfpTitle(e.target.value)} />
              <Input placeholder="Account Name" value={rfpAccount} onChange={(e) => setRfpAccount(e.target.value)} />
            </div>
            <textarea
              rows={5}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs font-mono"
              value={rfpCsv}
              onChange={(e) => setRfpCsv(e.target.value)}
            />
            <Button disabled={!rfpTitle.trim() || !rfpAccount.trim() || rfpMut.isPending} onClick={() => rfpMut.mutate()}>
              Auto-Solve CSV with Evidence Citations
            </Button>
            {data?.rfpQuestionnaires.map((q) => (
              <div key={q.id} className="rounded-lg border border-border p-3 text-xs">
                <strong>{q.title}</strong> ({q.accountName}) — {q.answeredRows}/{q.totalRows} grounded answers
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-primary" />
              <h2 className="text-base font-semibold">Council Buyer Red-Team Reviewer (#30)</h2>
            </div>
            <textarea
              rows={4}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
              placeholder="Paste proposal draft to stress-test against CISO, CFO, Procurement + Kahneman, Taleb & Munger…"
              value={rtProposal}
              onChange={(e) => setRtProposal(e.target.value)}
            />
            <Button disabled={rtProposal.trim().length < 20 || rtMut.isPending} onClick={() => rtMut.mutate()}>
              Run 6-Persona Red-Team Review
            </Button>
            {redTeamReport && (
              <div className="space-y-2 border-t border-border pt-3">
                <div className="text-sm font-semibold">Overall Readiness: {redTeamReport.overallReadiness}/100</div>
                {redTeamReport.critiques.map((cr) => (
                  <div key={cr.persona} className="rounded-lg border border-border p-2.5 text-xs space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>{cr.persona}</span>
                      <span>{cr.verdict.toUpperCase()} ({cr.score}/100)</span>
                    </div>
                    <div className="text-muted-foreground">{cr.findings.join(' ')}</div>
                    <div className="text-foreground"><strong>Fix:</strong> {cr.requiredFix}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!isLoading && tab === 'calls' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Sales Call Ingest — Gong / Zoom / Teams / Meet (#31)</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                value={callProvider}
                onChange={(e) => setCallProvider(e.target.value as 'gong' | 'zoom' | 'teams' | 'meet' | 'manual')}
              >
                <option value="gong">Gong</option>
                <option value="zoom">Zoom</option>
                <option value="teams">Microsoft Teams</option>
                <option value="meet">Google Meet</option>
              </select>
              <Input placeholder="Call title" value={callTitle} onChange={(e) => setCallTitle(e.target.value)} />
            </div>
            <textarea
              rows={5}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs"
              placeholder="Buyer CFO: We love the ROI sheet, saved 8 hours/week, but security needs SOC2 proof before dropping Highspot."
              value={callTranscript}
              onChange={(e) => setCallTranscript(e.target.value)}
            />
            <Button disabled={!callTitle.trim() || !callTranscript.trim() || callMut.isPending} onClick={() => callMut.mutate()}>
              Harvest Quotes, Objections & Competitors
            </Button>
          </div>

          <div className="space-y-3">
            {data?.callIngests.map((job) => (
              <div key={job.id} className="rounded-xl border border-border bg-card p-4 text-xs space-y-2">
                <div className="text-sm font-semibold">{job.title} ({job.provider})</div>
                <div><strong>Competitors:</strong> {job.competitorsJson.join(', ') || 'None mentioned'}</div>
                <div><strong>Quotes:</strong> {job.quotesJson.length} · <strong>Objections:</strong> {job.objectionsJson.length} · <strong>Pain points:</strong> {job.painPointsJson.length}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'localize' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Multi-Language Localization & Dubbing (#27)</h2>
            <select
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              value={locLocale}
              onChange={(e) => setLocLocale(e.target.value as 'en' | 'fr' | 'de' | 'es' | 'ja')}
            >
              <option value="fr">Français (fr)</option>
              <option value="de">Deutsch (de)</option>
              <option value="es">Español (es)</option>
              <option value="ja">日本語 (ja)</option>
              <option value="en">English (en)</option>
            </select>
            <Input placeholder="Source title" value={locTitle} onChange={(e) => setLocTitle(e.target.value)} />
            <Input placeholder="Source summary" value={locSummary} onChange={(e) => setLocSummary(e.target.value)} />
            <Button disabled={!locTitle.trim() || locMut.isPending} onClick={() => locMut.mutate()}>
              Generate Localized VTT & Dubbing Manifest
            </Button>
            {data?.localizedAssets.map((a) => (
              <div key={a.id} className="rounded-lg border border-border p-3 text-xs">
                <strong>[{a.locale.toUpperCase()}] {a.translatedTitle}</strong>
                <div className="text-muted-foreground">{a.translatedSummary}</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Automated PII / Logo Blur-Box Redaction (#28)</h2>
            <Input placeholder="Redaction track label" value={redTitle} onChange={(e) => setRedTitle(e.target.value)} />
            <Input placeholder="Detected PII / Logo string" value={redText} onChange={(e) => setRedText(e.target.value)} />
            <Button disabled={!redTitle.trim() || redMut.isPending} onClick={() => redMut.mutate()}>
              Generate FFmpeg Blur & Audio Bleep Track
            </Button>
            {data?.redactionTracks.map((t) => (
              <div key={t.id} className="rounded-lg border border-border p-3 text-xs space-y-1">
                <div className="font-semibold">{t.title} ({t.blurBoxesJson.length} blurs, {t.audioBleepsJson.length} bleeps)</div>
                <code className="block break-all rounded bg-muted/60 p-2 text-[11px]">{t.ffmpegFilterGraph}</code>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
