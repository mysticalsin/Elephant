import type { RouteSkillsHttpResponse, WasmEvalResponse } from '@vision/gtm-contract';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  FlaskConical,
  RefreshCw,
  Route,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  useCreateGtmSkillExperiment,
  useGtmRainRoyalties,
  useGtmSkillExperiments,
  useGtmSkillsCatalog,
  useRouteGtmSkills,
  useSyncRainSkills,
  useUploadGtmSkill,
  useWasmEvalSkill,
} from '@/lib/gtm-v2';

const STARTER_SKILL_MD = `---
skill_id: local/exec-trigger-opener
version: 1.0.0
author: Revenue Ops
category: outbound_opener
channels: [email, linkedin]
---

# Executive Trigger Opener

Open with one verbatim researched quote and close with a single Cal.diy scheduling question.
`;

function formatMicrocentsUsd(microcents: number): string {
  return `$${(microcents / 100_000_000).toFixed(4)}`;
}

export default function GtmSkillsPage() {
  const catalog = useGtmSkillsCatalog({ include_revoked: true });
  const experiments = useGtmSkillExperiments();
  const royalties = useGtmRainRoyalties();

  const syncRain = useSyncRainSkills();
  const uploadSkill = useUploadGtmSkill();
  const wasmEval = useWasmEvalSkill();
  const routeSkills = useRouteGtmSkills();
  const createExperiment = useCreateGtmSkillExperiment();

  // Upload SKILL.md state
  const [skillMarkdown, setSkillMarkdown] = useState(STARTER_SKILL_MD);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadIndustries, setUploadIndustries] = useState('fintech,saas');
  const [uploadPersonas, setUploadPersonas] = useState('vp_sales,cro');

  // WASM sandbox evaluator state
  const [wasmSkillId, setWasmSkillId] = useState('rain.elephant.wasm-signal-scorer');
  const [wasmVersion, setWasmVersion] = useState('1.0.0');
  const [wasmInputScore, setWasmInputScore] = useState('72');
  const [wasmResult, setWasmResult] = useState<WasmEvalResponse | null>(null);

  // Router tester state
  const [routeIndustry, setRouteIndustry] = useState('fintech');
  const [routePersona, setRoutePersona] = useState('vp_sales');
  const [routeChannel, setRouteChannel] = useState('email');
  const [routeRegion, setRouteRegion] = useState('EMEA');
  const [routeResult, setRouteResult] = useState<RouteSkillsHttpResponse | null>(null);

  // Experiment creation state
  const [expName, setExpName] = useState('');
  const [expSegment, setExpSegment] = useState('emea_fintech_vp');
  const [expControlId, setExpControlId] = useState('rain.elephant.concise-email-framework');
  const [expControlVer, setExpControlVer] = useState('1.0.0');
  const [expTreatId, setExpTreatId] = useState('rain.elephant.linkedin-human-etiquette');
  const [expTreatVer, setExpTreatVer] = useState('1.0.0');
  const [expMinSample, setExpMinSample] = useState('100');

  async function handleSyncRain() {
    try {
      const res = await syncRain.mutateAsync();
      toast.success({
        title: `Synced ${res.synced_count} Rain skill(s)`,
        description: `Verified Ed25519 key ${res.verified_key_id}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Rain sync failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUploadSkill() {
    setUploadError(null);
    if (!skillMarkdown.trim()) return;
    try {
      const created = await uploadSkill.mutateAsync({
        skill_markdown: skillMarkdown,
        industries: uploadIndustries
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        personas: uploadPersonas
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      toast.success({
        title: `Uploaded ${created.skill_id}@${created.version}`,
        description: 'Passed static prompt-injection and security linter.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Skill linter rejected upload.';
      setUploadError(msg);
      toast.error({ title: 'Skill upload blocked by linter', description: msg });
    }
  }

  async function handleWasmEval() {
    try {
      const res = await wasmEval.mutateAsync({
        skill_id: wasmSkillId.trim() || null,
        version: wasmVersion.trim() || null,
        input_score: Number(wasmInputScore) || 0,
      });
      setWasmResult(res);
    } catch (err) {
      toast.error({
        title: 'WASM evaluation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRouteSkills() {
    try {
      const res = await routeSkills.mutateAsync({
        industry: routeIndustry.trim() || null,
        persona: routePersona.trim() || null,
        channel: routeChannel.trim() || null,
        region: routeRegion.trim() || null,
        limit: 5,
      });
      setRouteResult(res);
    } catch (err) {
      toast.error({
        title: 'Skill routing failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateExperiment() {
    if (!expName.trim()) return;
    try {
      await createExperiment.mutateAsync({
        name: expName.trim(),
        segment_key: expSegment.trim() || 'default',
        control_skill_id: expControlId.trim(),
        control_version: expControlVer.trim(),
        treatment_skill_id: expTreatId.trim(),
        treatment_version: expTreatVer.trim(),
        min_sample_per_arm: Math.max(100, Number(expMinSample) || 100),
      });
      setExpName('');
      toast.success({ title: 'Skill A/B experiment created' });
    } catch (err) {
      toast.error({
        title: 'Could not create experiment',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const cachedSkills = catalog.data?.cached_skills ?? [];
  const rainCatalog = catalog.data?.rain_catalog ?? [];
  const experimentList = experiments.data ?? [];
  const royaltyList = royalties.data ?? [];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Skills & Rain"
        description="Signed Rain Marketplace GTM playbooks, static prompt-injection linting, wasmtime scoring sandbox, Glass-Box routing, and real-vs-simulated royalty ledger."
        actions={
          <Button size="sm" loading={syncRain.isPending} onClick={() => void handleSyncRain()}>
            <RefreshCw aria-hidden="true" />
            Sync Rain Marketplace
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[catalog.error, experiments.error, royalties.error]} />

      {/* Enterprise Reservoir & Rain Drops governance strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-averse-mid/40 bg-averse px-5 py-3.5 text-xs text-white shadow-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="inline-flex items-center gap-2 font-mono uppercase tracking-[0.14em] text-pousse">
            <span className="size-1.5 rounded-full bg-pousse" aria-hidden="true" />
            Reservoir · {cachedSkills.length} governed method(s)
          </span>
          <span className="font-mono text-bruine/85">
            Rain Drops · {rainCatalog.length} signed release(s)
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-bruine/85">
            <span className="size-1.5 rounded-full bg-eclaircie" aria-hidden="true" />
            Rainmakers · Peer-reviewed &amp; attributed
          </span>
        </div>
        <span className="inline-flex items-center rounded-[6px] bg-pousse px-2.5 py-1 font-mono text-[11px] font-semibold text-averse">
          Ed25519 · Trace-Backed
        </span>
      </div>

      <Tabs defaultValue="catalog">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="catalog">
            <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
            Catalog ({cachedSkills.length + rainCatalog.length})
          </TabsTrigger>
          <TabsTrigger value="upload">
            <Upload className="mr-1.5 size-4" aria-hidden="true" />
            Upload SKILL.md
          </TabsTrigger>
          <TabsTrigger value="testers">
            <Cpu className="mr-1.5 size-4" aria-hidden="true" />
            WASM Sandbox &amp; Router
          </TabsTrigger>
          <TabsTrigger value="experiments">
            <FlaskConical className="mr-1.5 size-4" aria-hidden="true" />
            Experiments &amp; Royalties
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Marketplace & Cached Catalog */}
        <TabsContent value="catalog" className="space-y-6">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">
                Installed &amp; Cached Skills ({cachedSkills.length})
              </h2>
              <span className="font-mono text-xs text-ardoise dark:text-muted-foreground">
                Reservoir · Private &amp; Pinned Playbooks
              </span>
            </div>
            {cachedSkills.length === 0 ? (
              <EmptyState
                icon={Sparkles}
                title="No cached skills yet"
                description="Click Sync Rain Marketplace or upload a custom SKILL.md to get started."
                className="py-8"
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {cachedSkills.map((skill, idx) => (
                  <article
                    key={skill.id}
                    className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-semibold text-heading">
                          {skill.skill_id}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="font-mono">
                            Drop #{String(idx + 1).padStart(2, '0')} · v{skill.version}
                          </span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-foreground">
                            <span
                              className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                              aria-hidden="true"
                            />
                            by {skill.author_name}
                          </span>
                          <span>·</span>
                          <span>{skill.category}</span>
                        </p>
                      </div>
                      {skill.kill_switch_revoked ? (
                        <Badge tone="danger" className="rounded-[6px]">
                          <ShieldOff aria-hidden="true" />
                          Revoked
                        </Badge>
                      ) : (
                        <Badge tone="success" className="rounded-[6px]">
                          <ShieldCheck aria-hidden="true" />
                          Ed25519 Verified
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <Badge tone="purple" className="rounded-[6px] font-mono">
                        {skill.kind}
                      </Badge>
                      <Badge tone="neutral" className="rounded-[6px] font-mono">
                        {skill.royalty_bps} bps
                      </Badge>
                      <Badge tone="neutral" className="rounded-[6px] font-mono">
                        {skill.source}
                      </Badge>
                    </div>
                    <p className="truncate font-mono text-[0.7rem] text-muted-foreground">
                      sig: {skill.ed25519_signature.slice(0, 24)}… · sha:{skill.sha256.slice(0, 12)}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          {rainCatalog.length > 0 ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-heading">
                  Rain Marketplace Directory ({rainCatalog.length})
                </h2>
                <span className="font-mono text-xs text-ardoise dark:text-muted-foreground">
                  Signed Rain Drops · Attribution &amp; Royalties
                </span>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {rainCatalog.map((item, idx) => (
                  <article
                    key={`${item.skill_id}@${item.latest_version}`}
                    className="space-y-2 rounded-3xl border border-border bg-card/80 p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-heading">
                        {item.skill_id}
                      </span>
                      <Badge tone="purple" className="rounded-[6px] font-mono">
                        Drop #{String(idx + 1).padStart(2, '0')} · v{item.latest_version}
                      </Badge>
                    </div>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <span
                          className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                          aria-hidden="true"
                        />
                        {item.author_name}
                      </span>
                      <span>·</span>
                      <span>{item.category}</span>
                      <span>·</span>
                      <span className="font-mono">{item.royalty_bps} bps</span>
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {item.channels.map((ch) => (
                        <Badge key={ch} tone="neutral" className="rounded-[6px] font-mono">
                          {ch}
                        </Badge>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ) : null}
        </TabsContent>

        {/* Tab 2: Upload Custom SKILL.md */}
        <TabsContent value="upload" className="space-y-4">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-heading">Upload Custom SKILL.md</h2>
                <p className="text-xs text-muted-foreground">
                  Server-side static prompt-injection &amp; exfiltration linter verifies every upload
                  before caching in your Reservoir.
                </p>
              </div>
              <Badge tone="purple" className="rounded-[6px] font-mono">
                Static Linter Enforced
              </Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="skill-industries">Target Industries (CSV)</Label>
                <Input
                  id="skill-industries"
                  value={uploadIndustries}
                  onChange={(e) => setUploadIndustries(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="skill-personas">Target Personas (CSV)</Label>
                <Input
                  id="skill-personas"
                  value={uploadPersonas}
                  onChange={(e) => setUploadPersonas(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="skill-md-input">SKILL.md Source</Label>
              <textarea
                id="skill-md-input"
                rows={10}
                value={skillMarkdown}
                onChange={(e) => setSkillMarkdown(e.target.value)}
                className="w-full rounded-2xl border border-input bg-background p-4 font-mono text-xs text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
              />
            </div>

            {uploadError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Linter Finding</p>
                  <p className="mt-0.5">{uploadError}</p>
                </div>
              </div>
            ) : null}

            <div className="flex justify-end">
              <Button
                size="sm"
                loading={uploadSkill.isPending}
                onClick={() => void handleUploadSkill()}
              >
                <Upload aria-hidden="true" />
                Lint &amp; Upload Skill
              </Button>
            </div>
          </section>
        </TabsContent>

        {/* Tab 3: WASM Sandbox Evaluator & Glass-Box Skill Router */}
        <TabsContent value="testers" className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
              <Cpu className="size-5 text-primary" aria-hidden="true" />
              wasmtime Sandbox Scoring Evaluator
            </h2>
            <p className="text-xs text-muted-foreground">
              Fuel-metered, memory-capped, zero-network WASM execution for deterministic fit score
              adjustments.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="wasm-skill-id">Skill ID</Label>
                <Input
                  id="wasm-skill-id"
                  value={wasmSkillId}
                  onChange={(e) => setWasmSkillId(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="wasm-ver">Version</Label>
                <Input
                  id="wasm-ver"
                  value={wasmVersion}
                  onChange={(e) => setWasmVersion(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="wasm-input">Input Score</Label>
                <Input
                  id="wasm-input"
                  type="number"
                  value={wasmInputScore}
                  onChange={(e) => setWasmInputScore(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <Button size="sm" loading={wasmEval.isPending} onClick={() => void handleWasmEval()}>
              Evaluate in Sandbox
            </Button>
            {wasmResult ? (
              <div className="rounded-2xl border border-success-text/30 bg-success-soft p-4 text-xs text-success-text">
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {wasmResult.skill_id}@{wasmResult.version}
                </p>
                <p className="mt-1 font-mono">
                  Input {wasmResult.input_score} -&gt; Output {wasmResult.output_score} (
                  {wasmResult.elapsed_ms} ms)
                </p>
              </div>
            ) : null}
          </section>

          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
              <Route className="size-5 text-primary" aria-hidden="true" />
              Glass-Box Skill Router
            </h2>
            <p className="text-xs text-muted-foreground">
              Inspect exact skill ranking, match reasons, SHA-256 hashes, and A/B arm assignment.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                aria-label="Router industry"
                placeholder="Industry"
                value={routeIndustry}
                onChange={(e) => setRouteIndustry(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router persona"
                placeholder="Persona"
                value={routePersona}
                onChange={(e) => setRoutePersona(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router channel"
                placeholder="Channel"
                value={routeChannel}
                onChange={(e) => setRouteChannel(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router region"
                placeholder="Region"
                value={routeRegion}
                onChange={(e) => setRouteRegion(e.target.value)}
                className="h-10 text-sm"
              />
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={routeSkills.isPending}
              onClick={() => void handleRouteSkills()}
            >
              Simulate Skill Routing
            </Button>
            {routeResult ? (
              <div className="space-y-2">
                {routeResult.ab_arm ? (
                  <Badge tone="purple" className="rounded-[6px] font-mono">
                    A/B Arm: {routeResult.ab_arm}
                  </Badge>
                ) : null}
                <ul className="space-y-2">
                  {routeResult.matches.map((match) => (
                    <li
                      key={`${match.skill_id}@${match.version}`}
                      className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-heading">
                          {match.skill_id}@{match.version}
                        </span>
                        <Badge tone="success" className="rounded-[6px] font-mono">
                          Score {match.score.toFixed(1)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        Reasons: {match.match_reasons.join(' · ') || 'Baseline match'}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        </TabsContent>

        {/* Tab 4: Skill A/B Experiments & Rain Royalty Ledger */}
        <TabsContent value="experiments" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">Skill A/B Experiments</h2>
              <Badge tone="purple" className="rounded-[6px] font-mono">
                Minimum sample: 100 / arm
              </Badge>
            </div>
            <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-7">
              <Input
                aria-label="Experiment name"
                placeholder="Experiment name"
                value={expName}
                onChange={(e) => setExpName(e.target.value)}
                className="h-10 text-sm lg:col-span-2"
              />
              <Input
                aria-label="Segment key"
                placeholder="Segment key"
                value={expSegment}
                onChange={(e) => setExpSegment(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Control skill"
                placeholder="Control skill@ver"
                value={expControlId}
                onChange={(e) => setExpControlId(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Control version"
                value={expControlVer}
                onChange={(e) => setExpControlVer(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Treatment skill"
                value={expTreatId}
                onChange={(e) => setExpTreatId(e.target.value)}
                className="h-10 text-sm"
              />
              <div className="flex gap-1.5">
                <Input
                  aria-label="Treatment version"
                  value={expTreatVer}
                  onChange={(e) => setExpTreatVer(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Minimum sample per arm"
                  type="number"
                  min={100}
                  value={expMinSample}
                  onChange={(e) => setExpMinSample(e.target.value)}
                  className="h-10 w-20 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                loading={createExperiment.isPending}
                onClick={() => void handleCreateExperiment()}
              >
                Create Experiment
              </Button>
            </div>

            {experimentList.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {experimentList.map((exp) => (
                  <div
                    key={exp.id}
                    className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-heading">{exp.name}</span>
                      <Badge tone="purple" className="rounded-[6px] font-mono">
                        {exp.status}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-muted-foreground">
                      Control: {exp.control_skill_id}@{exp.control_version} vs Treatment:{' '}
                      {exp.treatment_skill_id}@{exp.treatment_version}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      Segment: {exp.segment_key} · min_sample_per_arm = {exp.min_sample_per_arm}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="space-y-3 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                <Coins className="size-5 text-primary" aria-hidden="true" />
                Rain Royalty Ledger
              </h2>
              <Badge tone="success" className="rounded-[6px]">
                Real sends separated from Dry-run
              </Badge>
            </div>

            {royaltyList.length === 0 ? (
              <p className="text-sm text-muted-foreground">No skill royalty events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Skill</th>
                      <th className="px-4 py-2.5 font-semibold">Real Send Events</th>
                      <th className="px-4 py-2.5 font-semibold">Real Royalty Accrued</th>
                      <th className="px-4 py-2.5 font-semibold">Dry-run Simulated Events</th>
                      <th className="px-4 py-2.5 font-semibold">Simulated Royalty ($0 billed)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {royaltyList.map((row) => (
                      <tr key={`${row.skill_id}@${row.skill_version}`}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-heading">
                          {row.skill_id}@{row.skill_version}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-success-text">
                          {row.real_send_events}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-success-text">
                          {formatMicrocentsUsd(row.real_royalty_microcents)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted-foreground">
                          {row.simulated_events}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted-foreground">
                          {formatMicrocentsUsd(row.simulated_royalty_microcents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
