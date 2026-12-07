import {
  BookOpen,
  Code2,
  Copy,
  ExternalLink,
  FlaskConical,
  Globe,
  Magnet,
  Megaphone,
  Plus,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  useAbmBatches,
  useCreateAbmBatch,
  useCreateGtmBattlecard,
  useCreateGtmCampaign,
  useCreateGtmExperiment,
  useCreateGtmWidget,
  useCreateLeadMagnet,
  useDeleteGtmBattlecard,
  useDeleteGtmCampaign,
  useDeleteGtmWidget,
  useGtmBattlecards,
  useGtmCampaigns,
  useGtmExperiments,
  useGtmLeadMagnets,
  useGtmPlaybooks,
  useGtmWidgets,
  useUpdateGtmExperiment,
} from '@/lib/gtm';

/**
 * Elephant Wave 1 — GTM & Marketing Command Center:
 * Campaigns & Short Links (#8), ABM Microsite Factory (#1/#2), SEO Proof Hub (#3),
 * OTP-Gated Lead Magnets (#4), A/B & Bandit Lab (#7), Embeddable Proof Widgets (#9),
 * Competitive Battlecards (#10), and Built-in Marketing & Sales Playbooks.
 */
export default function GtmMarketingPage() {
  const [tab, setTab] = useState('campaigns');

  const campaigns = useGtmCampaigns();
  const createCampaign = useCreateGtmCampaign();
  const deleteCampaign = useDeleteGtmCampaign();

  const abm = useAbmBatches();
  const createAbm = useCreateAbmBatch();

  const experiments = useGtmExperiments();
  const createExp = useCreateGtmExperiment();
  const updateExp = useUpdateGtmExperiment();

  const magnets = useGtmLeadMagnets();
  const createMagnet = useCreateLeadMagnet();

  const widgets = useGtmWidgets();
  const createWidget = useCreateGtmWidget();
  const deleteWidget = useDeleteGtmWidget();

  const battlecards = useGtmBattlecards();
  const createCard = useCreateGtmBattlecard();
  const deleteCard = useDeleteGtmBattlecard();

  const playbooks = useGtmPlaybooks();

  // Campaign form state
  const [campName, setCampName] = useState('');
  const [campChannel, setCampChannel] = useState('abm');
  const [campCode, setCampCode] = useState('');
  const [campTarget, setCampTarget] = useState('/solutions');

  // ABM form state
  const [abmName, setAbmName] = useState('');
  const [abmCsv, setAbmCsv] = useState(
    'company,domain,industry,persona,pain_point\nNorthwind Freight,northwind-freight.io,Logistics,VP Operations,Invoice processing speed\nSolstice Bank,solstice-bank.com,Financial Services,CISO,Enterprise security reviews',
  );

  // Lead Magnet form state
  const [magTitle, setMagTitle] = useState('');
  const [magHeadline, setMagHeadline] = useState('');
  const [magDesc, setMagDesc] = useState('');

  // Experiment form state
  const [expName, setExpName] = useState('');
  const [expMode, setExpMode] = useState<'bandit_ucb1' | 'ab_even'>('bandit_ucb1');
  const [varA, setVarA] = useState('Standard Story Hero');
  const [varB, setVarB] = useState('Metric-First Proof Hero');

  // Widget form state
  const [widName, setWidName] = useState('');
  const [widKind, setWidKind] = useState('proof_carousel');
  const [widTheme, setWidTheme] = useState('auto');

  // Battlecard form state
  const [bcComp, setBcComp] = useState('');
  const [bcTitle, setBcTitle] = useState('');
  const [bcSummary, setBcSummary] = useState('');
  const [bcOurs, setBcOurs] = useState('Consent-first buyer telemetry with instant edge delivery');
  const [bcTheirs, setBcTheirs] = useState('Silent tracking on slow legacy portals');
  const [bcObj, setBcObj] = useState('We already have a portal');
  const [bcResp, setBcResp] = useState('Customers switched in 48 hours and doubled completion rates.');

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text);
    toast({ title: `${label} copied` });
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="GTM & Marketing"
        description="Run ABM microsite factories, OTP-gated lead magnets, A/B & bandit experiments, embeddable proof widgets, battlecards, and campaigns from one engine."
        actions={
          <Link
            to="/solutions"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            <Globe className="h-4 w-4 text-primary" />
            Open SEO Proof Hub
            <ExternalLink className="h-3.5 w-3.5 opacity-60" />
          </Link>
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="space-y-6">
        <TabsList className="flex flex-wrap gap-1 h-auto p-1">
          <TabsTrigger value="campaigns" className="gap-1.5">
            <Megaphone className="h-3.5 w-3.5" />
            Campaigns
          </TabsTrigger>
          <TabsTrigger value="abm" className="gap-1.5">
            <Users className="h-3.5 w-3.5" />
            ABM Factory
          </TabsTrigger>
          <TabsTrigger value="magnets" className="gap-1.5">
            <Magnet className="h-3.5 w-3.5" />
            Lead Magnets
          </TabsTrigger>
          <TabsTrigger value="experiments" className="gap-1.5">
            <FlaskConical className="h-3.5 w-3.5" />
            A/B & Bandit Lab
          </TabsTrigger>
          <TabsTrigger value="widgets" className="gap-1.5">
            <Code2 className="h-3.5 w-3.5" />
            Proof Widgets
          </TabsTrigger>
          <TabsTrigger value="battlecards" className="gap-1.5">
            <Swords className="h-3.5 w-3.5" />
            Battlecards
          </TabsTrigger>
          <TabsTrigger value="playbooks" className="gap-1.5">
            <BookOpen className="h-3.5 w-3.5" />
            Playbooks
          </TabsTrigger>
        </TabsList>

        {/* -------------------------------------------------- CAMPAIGNS (#8) */}
        <TabsContent value="campaigns" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-5 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!campName.trim()) return;
              await createCampaign.mutateAsync({
                name: campName.trim(),
                channel: campChannel,
                ...(campCode.trim() ? { shortCode: campCode.trim().toLowerCase() } : {}),
                targetUrl: campTarget.trim() || '/solutions',
              });
              setCampName('');
              setCampCode('');
              toast({ title: 'Campaign created' });
            }}
          >
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="camp-name">Campaign name</Label>
              <Input
                id="camp-name"
                placeholder="Q4 Logistics ABM Blitz"
                value={campName}
                onChange={(e) => setCampName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="camp-channel">Channel</Label>
              <select
                id="camp-channel"
                value={campChannel}
                onChange={(e) => setCampChannel(e.target.value)}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              >
                <option value="abm">ABM</option>
                <option value="outbound">Outbound</option>
                <option value="inbound">Inbound</option>
                <option value="events">Events</option>
                <option value="partner">Partner</option>
                <option value="social">Social</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="camp-code">Vanity short code</Label>
              <Input
                id="camp-code"
                placeholder="q4-freight"
                value={campCode}
                onChange={(e) => setCampCode(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="camp-target">Target path</Label>
              <div className="flex gap-2">
                <Input
                  id="camp-target"
                  value={campTarget}
                  onChange={(e) => setCampTarget(e.target.value)}
                />
                <Button type="submit" disabled={createCampaign.isPending}>
                  <Plus className="h-4 w-4" />
                  Launch
                </Button>
              </div>
            </div>
          </form>

          <div className="grid gap-4">
            {(campaigns.data?.items ?? []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                No campaigns yet. Launch your first campaign above to mint a tracked `/go/:code`
                short link and live funnel.
              </div>
            ) : (
              (campaigns.data?.items ?? []).map((c) => (
                <div
                  key={c.id}
                  className="rounded-2xl border border-border bg-card p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold">{c.name}</h3>
                        <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary uppercase">
                          {c.channel}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {c.shortUrl} → {c.targetUrl} · UTM: {c.utmSource}/{c.utmMedium}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => copyText(c.shortUrl, 'Short link')}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy `/go/{c.shortCode}`
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => deleteCampaign.mutate(c.id)}
                        aria-label={`Delete ${c.name}`}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                    {(
                      [
                        ['Clicks', c.funnel.click],
                        ['Impressions', c.funnel.impression],
                        ['OTP Verified', c.funnel.otp_verified],
                        ['50% Watched', c.funnel.watched_50],
                        ['Downloads', c.funnel.download],
                        ['Conversions', c.funnel.conversion],
                      ] as const
                    ).map(([label, val]) => (
                      <div key={label} className="rounded-xl bg-muted/50 px-3 py-2">
                        <div className="text-lg font-semibold">{val}</div>
                        <div className="text-[11px] text-muted-foreground">{label}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- ABM FACTORY (#1 & #2) */}
        <TabsContent value="abm" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!abmName.trim() || !abmCsv.trim()) return;
              const res = (await createAbm.mutateAsync({
                name: abmName.trim(),
                csv: abmCsv,
                customer: 'mantu',
              })) as { batch: { totalAccounts: number } };
              setAbmName('');
              toast({ title: `Generated ${res.batch.totalAccounts} personalized ABM microsites` });
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  1-to-1 ABM Microsite Batch Factory
                </h2>
                <p className="text-xs text-muted-foreground">
                  Paste target accounts (`company,domain,industry,persona,pain_point`) to
                  auto-generate published `/p/:slug` microsites with industry-matched customer
                  stories.
                </p>
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="abm-name">Batch name</Label>
                <Input
                  id="abm-name"
                  placeholder="Enterprise Target 50 — Q4"
                  value={abmName}
                  onChange={(e) => setAbmName(e.target.value)}
                  required
                />
              </div>
              <div className="flex items-end">
                <Button type="submit" disabled={createAbm.isPending}>
                  <Sparkles className="h-4 w-4" />
                  {createAbm.isPending ? 'Generating microsites…' : 'Generate ABM Microsites'}
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="abm-csv">Accounts CSV</Label>
              <textarea
                id="abm-csv"
                rows={4}
                className="w-full rounded-xl border border-input bg-background p-3 font-mono text-xs"
                value={abmCsv}
                onChange={(e) => setAbmCsv(e.target.value)}
              />
            </div>
          </form>

          <div className="grid gap-4">
            {(abm.data?.items ?? []).map((batch) => (
              <div key={batch.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{batch.name}</h3>
                  <span className="text-xs text-muted-foreground">
                    {batch.totalAccounts} live microsites
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {batch.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="rounded-xl border border-border/70 bg-muted/30 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">{acc.companyName}</div>
                        <div className="text-xs text-muted-foreground truncate">
                          {acc.industry || 'Enterprise'} · {acc.domain || 'custom'}
                        </div>
                      </div>
                      <Link
                        to={`/p/${acc.landingSlug}`}
                        className="text-xs font-medium text-primary hover:underline shrink-0"
                      >
                        Open →
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- LEAD MAGNETS (#4) */}
        <TabsContent value="magnets" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-3 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!magTitle.trim() || !magHeadline.trim()) return;
              await createMagnet.mutateAsync({
                title: magTitle.trim(),
                headline: magHeadline.trim(),
                description: magDesc.trim(),
                requireCorporateEmail: true,
              });
              setMagTitle('');
              setMagHeadline('');
              setMagDesc('');
              toast({ title: 'Lead magnet published' });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="mag-title">Toolkit title</Label>
              <Input
                id="mag-title"
                placeholder="2026 Freight ROI Playbook"
                value={magTitle}
                onChange={(e) => setMagTitle(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mag-headline">Conversion headline</Label>
              <Input
                id="mag-headline"
                placeholder="Cut Invoice Cycles by 90% in 30 Days"
                value={magHeadline}
                onChange={(e) => setMagHeadline(e.target.value)}
                required
              />
            </div>
            <div className="flex gap-2 items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="mag-desc">Summary</Label>
                <Input
                  id="mag-desc"
                  placeholder="PDF + benchmark calculator"
                  value={magDesc}
                  onChange={(e) => setMagDesc(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={createMagnet.isPending}>
                <Plus className="h-4 w-4" />
                Publish
              </Button>
            </div>
          </form>

          <div className="grid gap-4 md:grid-cols-2">
            {(magnets.data?.items ?? []).map((m) => (
              <div key={m.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">{m.title}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">{m.headline}</p>
                  </div>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    CRO {m.croAudit.grade} ({m.croAudit.score})
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {m.verifiedLeads} verified / {m.totalLeads} captured leads
                  </span>
                  <Link to={m.publicUrl} className="font-medium text-primary hover:underline">
                    Open `{m.publicUrl}` →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- A/B & BANDIT LAB (#7) */}
        <TabsContent value="experiments" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-4 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!expName.trim()) return;
              await createExp.mutateAsync({
                name: expName.trim(),
                allocationMode: expMode,
                variants: [
                  { variantKey: 'control', label: varA.trim() || 'Control', config: { headline: varA } },
                  { variantKey: 'challenger', label: varB.trim() || 'Challenger', config: { headline: varB } },
                ],
              });
              setExpName('');
              toast({ title: 'Experiment started' });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="exp-name">Experiment name</Label>
              <Input
                id="exp-name"
                placeholder="Landing Hero Copy Test"
                value={expName}
                onChange={(e) => setExpName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-mode">Allocation</Label>
              <select
                id="exp-mode"
                value={expMode}
                onChange={(e) => setExpMode(e.target.value as 'bandit_ucb1' | 'ab_even')}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              >
                <option value="bandit_ucb1">UCB1 Multi-Armed Bandit</option>
                <option value="ab_even">50/50 A/B Split</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-a">Variant A / B</Label>
              <div className="flex gap-2">
                <Input id="exp-a" value={varA} onChange={(e) => setVarA(e.target.value)} />
                <Input value={varB} onChange={(e) => setVarB(e.target.value)} />
              </div>
            </div>
            <Button type="submit" disabled={createExp.isPending}>
              <FlaskConical className="h-4 w-4" />
              Start Experiment
            </Button>
          </form>

          <div className="grid gap-4">
            {(experiments.data?.items ?? []).map((exp) => (
              <div key={exp.id} className="rounded-2xl border border-border bg-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">{exp.name}</h3>
                    <p className="text-xs text-muted-foreground">
                      Mode: {exp.allocationMode} · Status: {exp.status} · Assign API:
                      `/api/public/gtm/experiments/{exp.slug}/assign`
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {exp.report.map((v) => {
                    const isWinner = exp.winnerVariantId === v.id;
                    return (
                      <div
                        key={v.id}
                        className="rounded-xl border border-border p-4 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-medium text-sm flex items-center gap-1.5">
                            {isWinner && <Trophy className="h-4 w-4 text-amber-500" />}
                            {v.label}
                          </div>
                          <div className="text-xs text-muted-foreground mt-1">
                            {v.impressions} imp · {v.conversions} conv ·{' '}
                            <strong>{v.conversionRate}% CVR</strong>
                            {v.liftVsControlPct !== null ? ` · Lift ${v.liftVsControlPct}%` : ''}
                            {v.confidencePct !== null ? ` · ${v.confidencePct}% conf` : ''}
                          </div>
                        </div>
                        {!isWinner && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              updateExp.mutate({
                                id: exp.id,
                                status: 'completed',
                                winnerVariantId: v.id,
                              })
                            }
                          >
                            Crown winner
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- PROOF WIDGETS (#9) */}
        <TabsContent value="widgets" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-4 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!widName.trim()) return;
              await createWidget.mutateAsync({
                name: widName.trim(),
                kind: widKind,
                theme: widTheme,
              });
              setWidName('');
              toast({ title: 'Embeddable widget created' });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="wid-name">Widget name</Label>
              <Input
                id="wid-name"
                placeholder="Pricing Page Proof Carousel"
                value={widName}
                onChange={(e) => setWidName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wid-kind">Format</Label>
              <select
                id="wid-kind"
                value={widKind}
                onChange={(e) => setWidKind(e.target.value)}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              >
                <option value="proof_carousel">Proof Carousel</option>
                <option value="chapter_spotlight">Chapter Spotlight</option>
                <option value="roi_calculator">ROI Calculator</option>
                <option value="case_study_badge">Case Study Badge</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wid-theme">Theme</Label>
              <select
                id="wid-theme"
                value={widTheme}
                onChange={(e) => setWidTheme(e.target.value)}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              >
                <option value="auto">Auto</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>
            <Button type="submit" disabled={createWidget.isPending}>
              <Code2 className="h-4 w-4" />
              Create Widget
            </Button>
          </form>

          <div className="grid gap-4">
            {(widgets.data?.items ?? []).map((w) => (
              <div key={w.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{w.name}</h3>
                    <p className="text-xs text-muted-foreground">
                      {w.kind} · {w.theme} · {w.impressions} impressions
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      to={w.embedUrl}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Preview
                    </Link>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyText(w.embedSnippet, 'Embed snippet')}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy snippet
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteWidget.mutate(w.id)}
                      aria-label={`Delete ${w.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <pre className="overflow-x-auto rounded-xl bg-muted/60 p-3 text-xs font-mono">
                  {w.embedSnippet}
                </pre>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- BATTLECARDS (#10) */}
        <TabsContent value="battlecards" className="space-y-6">
          <form
            className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!bcComp.trim() || !bcTitle.trim()) return;
              await createCard.mutateAsync({
                competitorName: bcComp.trim(),
                title: bcTitle.trim(),
                summary: bcSummary.trim(),
                visibility: 'public',
                differentiators: [
                  { dimension: 'Buyer Experience & Privacy', ours: bcOurs, theirs: bcTheirs },
                ],
                objections: [{ objection: bcObj, response: bcResp }],
              });
              setBcComp('');
              setBcTitle('');
              setBcSummary('');
              toast({ title: 'Battlecard published' });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="bc-comp">Competitor</Label>
              <Input
                id="bc-comp"
                placeholder="LegacyPortal"
                value={bcComp}
                onChange={(e) => setBcComp(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bc-title">Comparison title</Label>
              <Input
                id="bc-title"
                placeholder="Elephant vs LegacyPortal"
                value={bcTitle}
                onChange={(e) => setBcTitle(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bc-ours">Our advantage</Label>
              <Input id="bc-ours" value={bcOurs} onChange={(e) => setBcOurs(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bc-theirs">Their weakness</Label>
              <Input
                id="bc-theirs"
                value={bcTheirs}
                onChange={(e) => setBcTheirs(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bc-obj">Top objection</Label>
              <Input id="bc-obj" value={bcObj} onChange={(e) => setBcObj(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bc-resp">Evidence-backed response</Label>
              <Input id="bc-resp" value={bcResp} onChange={(e) => setBcResp(e.target.value)} />
            </div>
            <div className="md:col-span-2 flex items-center justify-between gap-3">
              <Input
                placeholder="Executive summary"
                value={bcSummary}
                onChange={(e) => setBcSummary(e.target.value)}
              />
              <Button type="submit" disabled={createCard.isPending}>
                <Swords className="h-4 w-4" />
                Publish `/vs` Page
              </Button>
            </div>
          </form>

          <div className="grid gap-4 md:grid-cols-2">
            {(battlecards.data?.items ?? []).map((card) => (
              <div key={card.id} className="rounded-2xl border border-border bg-card p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{card.title}</h3>
                    <p className="text-xs text-muted-foreground">
                      vs {card.competitorName} · {card.views} views
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {card.publicUrl && (
                      <Link
                        to={card.publicUrl}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        Open `{card.publicUrl}` →
                      </Link>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteCard.mutate(card.id)}
                      aria-label={`Delete ${card.title}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* -------------------------------------------------- PLAYBOOKS (marketingskills + sellbird) */}
        <TabsContent value="playbooks" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-border bg-card p-6 space-y-4">
              <h2 className="text-base font-semibold">LAARC Objection Playbook</h2>
              <div className="space-y-3">
                {(playbooks.data?.objections ?? []).map((obj) => (
                  <div key={obj.category} className="rounded-xl bg-muted/40 p-4 space-y-1.5">
                    <div className="font-medium text-sm">{obj.label}</div>
                    <p className="text-xs text-muted-foreground">{obj.strategy}</p>
                    <p className="text-xs">
                      <strong>Respond:</strong> {obj.laarcSteps.respond}
                    </p>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-2xl border border-border bg-card p-6 space-y-4">
              <h2 className="text-base font-semibold">Signal-Based Outreach Playbook</h2>
              <div className="space-y-3">
                {(playbooks.data?.signals ?? []).map((sig) => (
                  <div key={sig.kind} className="rounded-xl bg-muted/40 p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm">{sig.title}</span>
                      <span className="text-[11px] font-medium text-primary">
                        {sig.replyLiftBenchmark}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{sig.openingRule}</p>
                    <p className="text-xs">
                      <strong>Recommended asset:</strong> {sig.recommendedAsset}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
