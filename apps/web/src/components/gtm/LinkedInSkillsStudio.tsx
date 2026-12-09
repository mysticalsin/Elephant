import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Link2,
  MessageSquareText,
  Play,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  Wand2,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorShakeField, SmoothDisclosure } from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import {
  useLinkedInSkillsToolkit,
  useRunLinkedInSkill,
  type HumanizerAuditResult,
  type LinkedInSkillGoal,
  type LinkedInSkillSummary,
  type RunLinkedInSkillResponse,
} from '@/lib/plane-and-workflows';

const LINKEDIN_GOALS: readonly { id: LinkedInSkillGoal; label: string; hint: string }[] = [
  { id: 'comments', label: 'Comments', hint: 'Spark peer discussion in the thread' },
  { id: 'reposts', label: 'Reposts', hint: 'Quotable framework teams forward internally' },
  { id: 'leads', label: 'Leads', hint: 'Convert ICP readers into inbound DMs' },
  { id: 'saves', label: 'Saves', hint: 'Bookmark-worthy tactical reference' },
  { id: 'replies', label: 'Replies', hint: 'Natural dialogue on buyer threads' },
];

const SWEET_SPOT_MIN = 900;
const SWEET_SPOT_MAX = 1300;

function resolveSkillId(skill: LinkedInSkillSummary): string {
  return skill.skill_id ?? skill.id;
}

function isInSweetSpot(audit: HumanizerAuditResult): boolean {
  if (typeof audit.sweet_spot === 'boolean') return audit.sweet_spot;
  if (typeof audit.sweet_spot === 'object' && audit.sweet_spot !== null) {
    if (typeof audit.sweet_spot.in_range === 'boolean') return audit.sweet_spot.in_range;
  }
  return audit.char_count >= SWEET_SPOT_MIN && audit.char_count <= SWEET_SPOT_MAX;
}

export function LinkedInSkillsStudio() {
  const toolkitQuery = useLinkedInSkillsToolkit();
  const runSkill = useRunLinkedInSkill();

  const skills = toolkitQuery.data?.skills ?? [];
  const hookFormulas = toolkitQuery.data?.hook_formulas ?? [];
  const voiceRules = toolkitQuery.data?.voice_rules ?? [];

  const [skillFilter, setSkillFilter] = useState('');
  const [selectedSkillId, setSelectedSkillId] = useState<string>('');
  const [goal, setGoal] = useState<LinkedInSkillGoal>('comments');
  const [hookFormulaId, setHookFormulaId] = useState<string>('');
  const [hookGalleryOpen, setHookGalleryOpen] = useState(false);
  const [voiceRulesOpen, setVoiceRulesOpen] = useState(false);
  const [targetAudience, setTargetAudience] = useState('EMEA B2B SaaS Founders & VP Revenue Ops');
  const [inputText, setInputText] = useState('');
  const [queueForApproval, setQueueForApproval] = useState(true);
  const [inputShakeKey, setInputShakeKey] = useState(0);
  const [inputInvalid, setInputInvalid] = useState(false);

  const [result, setResult] = useState<RunLinkedInSkillResponse | null>(null);
  const [copiedPost, setCopiedPost] = useState(false);
  const [copiedComment, setCopiedComment] = useState(false);

  const activeSkill = useMemo(() => {
    if (skills.length === 0) return null;
    if (selectedSkillId) {
      const found = skills.find(
        (s) => s.id === selectedSkillId || s.skill_id === selectedSkillId,
      );
      if (found) return found;
    }
    return skills[0] ?? null;
  }, [skills, selectedSkillId]);

  const activeHook = useMemo(() => {
    if (!hookFormulaId) return null;
    return hookFormulas.find((h) => h.id === hookFormulaId) ?? null;
  }, [hookFormulas, hookFormulaId]);

  const filteredSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.category ?? '').toLowerCase().includes(q),
    );
  }, [skills, skillFilter]);

  function handleSelectSkill(skill: LinkedInSkillSummary) {
    setSelectedSkillId(resolveSkillId(skill));
    if (
      skill.default_goal === 'comments' ||
      skill.default_goal === 'reposts' ||
      skill.default_goal === 'leads' ||
      skill.default_goal === 'saves' ||
      skill.default_goal === 'replies'
    ) {
      setGoal(skill.default_goal);
    }
  }

  async function handleRun(event: FormEvent) {
    event.preventDefault();
    if (!activeSkill) return;
    const trimmed = inputText.trim();
    if (!trimmed) {
      setInputInvalid(true);
      setInputShakeKey((k) => k + 1);
      toast.error({ title: 'Paste topic, notes, draft, or URL before running a skill' });
      return;
    }
    setInputInvalid(false);
    try {
      const res = await runSkill.mutateAsync({
        skill_id: resolveSkillId(activeSkill),
        input_text: trimmed,
        ...(hookFormulaId ? { hook_formula_id: hookFormulaId } : {}),
        goal,
        ...(targetAudience.trim() ? { target_audience: targetAudience.trim() } : {}),
        queue_for_approval: queueForApproval,
      });
      setResult(res);
      setCopiedPost(false);
      setCopiedComment(false);
      toast.success({
        title: `${activeSkill.name} finished`,
        description: res.queued_draft_id
          ? `Humanizer score ${res.humanizer_audit.score}/100. Queued in LinkedIn & Outreach approval outbox.`
          : `Humanizer score ${res.humanizer_audit.score}/100 (${res.humanizer_audit.char_count} chars).`,
      });
    } catch (err) {
      toast.error({
        title: 'LinkedIn skill run failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCopyText(text: string, which: 'post' | 'comment') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'post') {
        setCopiedPost(true);
        window.setTimeout(() => setCopiedPost(false), 2000);
      } else {
        setCopiedComment(true);
        window.setTimeout(() => setCopiedComment(false), 2000);
      }
      toast.success({
        title: which === 'post' ? 'Copied post markdown' : 'Copied first-comment link',
      });
    } catch {
      toast.error({ title: 'Could not copy to clipboard' });
    }
  }

  const audit = result?.humanizer_audit ?? null;
  const sweetSpotOk = audit ? isInSweetSpot(audit) : false;
  const charGaugePct = audit
    ? Math.max(4, Math.min(100, Math.round((audit.char_count / 1600) * 100)))
    : 0;

  return (
    <div className="space-y-4">
      {/* Studio Banner */}
      <section className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Rain LinkedIn Content Engine
          </p>
          <h2 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-heading">
            LinkedIn Skills Studio ({skills.length} Skills · {hookFormulas.length} Viral Hook Formulas)
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Run any installed LinkedIn marketing skill with 2026 hook formulas, automatic AI-tell stripping, and 1-click Approval Outbox queueing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setVoiceRulesOpen((prev) => !prev)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground hover:bg-surface-subtle"
          >
            <BookOpen className="size-3.5 text-primary" aria-hidden="true" />
            <span>Voice Guardrails ({voiceRules.length})</span>
            {voiceRulesOpen ? (
              <ChevronDown className="size-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3" aria-hidden="true" />
            )}
          </button>

          <Link
            to="/gtm/outbound"
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs font-medium text-heading hover:border-border-strong hover:bg-card"
          >
            <Send className="size-3.5 text-primary" aria-hidden="true" />
            <span>LinkedIn &amp; Outreach Outbox</span>
            <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* Voice Rules Disclosure */}
      <SmoothDisclosure open={voiceRulesOpen}>
        <div className="studio-panel grid gap-2 bg-surface-sunken/70 p-4">
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
            Enforced LinkedIn Humanizer &amp; Voice Rules
          </p>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {voiceRules.map((rule) => (
              <li key={rule} className="flex items-start gap-2 text-xs text-foreground">
                <CheckCircle2
                  className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-green)]"
                  aria-hidden="true"
                />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </div>
      </SmoothDisclosure>

      {/* Main 2-Column Workbench */}
      <div className="grid gap-4 xl:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] xl:items-start">
        {/* Left: 12 Installed LinkedIn Skills Selector */}
        <aside
          aria-label="12 LinkedIn marketing skills"
          className="studio-panel overflow-hidden"
        >
          <div className="border-b border-divider bg-surface-sunken px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                <span>Installed Skills ({skills.length})</span>
              </span>
              <span className="studio-pill font-mono text-[10px]">Rain Verified</span>
            </div>
            <div className="relative mt-2">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter LinkedIn skills"
                value={skillFilter}
                onChange={(e) => setSkillFilter(e.target.value)}
                placeholder="Filter 12 skills..."
                className="h-7 w-full rounded-[6px] border border-border bg-card pl-7 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-[640px] divide-y divide-divider overflow-y-auto">
            {filteredSkills.map((skill, idx) => {
              const sid = resolveSkillId(skill);
              const isSelected = activeSkill ? resolveSkillId(activeSkill) === sid : false;
              return (
                <button
                  key={sid}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectSkill(skill)}
                  className={cn(
                    'studio-press flex w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors',
                    isSelected
                      ? 'bg-primary/[0.08] ring-1 ring-inset ring-primary/35'
                      : 'hover:bg-surface-subtle/70',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-heading">
                      <span className="font-mono text-[10.5px] font-normal text-muted-foreground">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span>{skill.name}</span>
                    </span>
                    {skill.category ? (
                      <span className="studio-pill font-mono text-[10px]">{skill.category}</span>
                    ) : null}
                  </div>
                  <p className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                    {skill.tagline ?? skill.description}
                  </p>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right: Runner Controls + Humanizer Output */}
        <div className="grid gap-4">
          <form onSubmit={(e) => void handleRun(e)} className="studio-panel grid gap-4 p-4">
            {/* Active Skill Header */}
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-divider pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="studio-pill border-primary/25 bg-success-soft text-success-text">
                    <Wand2 className="size-3" aria-hidden="true" />
                    <span>{activeSkill?.name ?? 'Select a skill'}</span>
                  </span>
                  {activeSkill ? (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {resolveSkillId(activeSkill)}
                    </span>
                  ) : null}
                </div>
                {activeSkill ? (
                  <p className="text-xs text-muted-foreground">{activeSkill.description}</p>
                ) : null}
              </div>
            </div>

            {/* Goal Segmented Switcher */}
            <div className="space-y-1.5">
              <span className="block font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                Optimization Goal
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="studio-seg flex-wrap" role="radiogroup" aria-label="LinkedIn post goal">
                  {LINKEDIN_GOALS.map((g) => (
                    <StudioTooltip key={g.id} content={g.hint} side="top">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={goal === g.id}
                        data-active={goal === g.id ? 'true' : 'false'}
                        onClick={() => setGoal(g.id)}
                        className="studio-seg-btn studio-press"
                      >
                        <Target className="size-3" aria-hidden="true" />
                        <span>{g.label}</span>
                      </button>
                    </StudioTooltip>
                  ))}
                </div>
              </div>
            </div>

            {/* 20 Canonical 2026 Hook Formulas Selector + Expandable Gallery */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="linkedin-hook-formula"
                  className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground"
                >
                  2026 Viral Hook Formula ({hookFormulas.length} canonical formulas)
                </label>
                <button
                  type="button"
                  onClick={() => setHookGalleryOpen((prev) => !prev)}
                  className="studio-press inline-flex items-center gap-1 text-[11.5px] font-medium text-link hover:underline"
                >
                  <span>{hookGalleryOpen ? 'Hide formula cards' : 'Browse all 20 formulas'}</span>
                  {hookGalleryOpen ? (
                    <ChevronDown className="size-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-3" aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <select
                  id="linkedin-hook-formula"
                  value={hookFormulaId}
                  onChange={(e) => setHookFormulaId(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Auto-select best hook for goal ({goal})</option>
                  {hookFormulas.map((hf) => (
                    <option key={hf.id} value={hf.id}>
                      {hf.name} {hf.category ? `[${hf.category}]` : ''}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  aria-label="Target audience"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  placeholder="Target audience (e.g. EMEA VP Sales & Founders)"
                  className="h-9 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </div>

              {activeHook ? (
                <div className="rounded-[7px] border border-primary/25 bg-success-soft/45 px-3 py-2 text-xs">
                  <p className="font-mono text-[11px] font-medium text-heading">
                    Template: {activeHook.template}
                  </p>
                  {activeHook.example ? (
                    <p className="mt-1 text-[11.5px] text-muted-foreground">
                      Example: &ldquo;{activeHook.example}&rdquo;
                    </p>
                  ) : null}
                </div>
              ) : null}

              <SmoothDisclosure open={hookGalleryOpen}>
                <div className="grid max-h-64 gap-2 overflow-y-auto rounded-[8px] border border-border bg-surface-sunken p-2.5 sm:grid-cols-2">
                  {hookFormulas.map((hf) => {
                    const selected = hookFormulaId === hf.id;
                    return (
                      <button
                        key={hf.id}
                        type="button"
                        onClick={() => {
                          setHookFormulaId(selected ? '' : hf.id);
                          setHookGalleryOpen(false);
                        }}
                        className={cn(
                          'studio-press flex flex-col gap-1 rounded-[7px] border p-2.5 text-left text-xs transition-colors',
                          selected
                            ? 'border-primary bg-card ring-1 ring-primary/30'
                            : 'border-border bg-card hover:border-border-strong',
                        )}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-semibold text-heading">{hf.name}</span>
                          {hf.best_for ? (
                            <span className="studio-pill font-mono text-[9.5px] uppercase">
                              {hf.best_for}
                            </span>
                          ) : null}
                        </div>
                        <p className="font-mono text-[10.5px] text-muted-foreground">
                          {hf.template}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </SmoothDisclosure>
            </div>

            {/* Source Input Textarea */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="linkedin-skill-input"
                  className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground"
                >
                  Topic, Rough Notes, Draft, or Source URL
                </label>
                <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                  {inputText.length} chars input
                </span>
              </div>
              <ErrorShakeField shakeKey={inputShakeKey} invalid={inputInvalid}>
                <textarea
                  id="linkedin-skill-input"
                  rows={5}
                  value={inputText}
                  onChange={(e) => {
                    setInputText(e.target.value);
                    if (inputInvalid && e.target.value.trim()) setInputInvalid(false);
                  }}
                  placeholder={
                    activeSkill?.input_placeholder ??
                    'Paste rough founder notes, a draft post, buyer objection, or URL...'
                  }
                  className="w-full resize-y rounded-[8px] border border-border bg-surface-subtle/60 p-3 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
            </div>

            {/* Footer Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-heading">
                <input
                  type="checkbox"
                  checked={queueForApproval}
                  onChange={(e) => setQueueForApproval(e.target.checked)}
                  className="size-4 accent-primary"
                />
                <span>Queue in Approval Outbox</span>
                <span className="font-normal text-muted-foreground">
                  (human review before publishing)
                </span>
              </label>

              <button
                type="submit"
                disabled={runSkill.isPending || !activeSkill}
                className="studio-press inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover disabled:opacity-50"
              >
                <Play className="size-3.5" aria-hidden="true" />
                <span>
                  {runSkill.isPending
                    ? `Running ${activeSkill?.name ?? 'Skill'}...`
                    : `Run ${activeSkill?.name ?? 'Skill'}`}
                </span>
              </button>
            </div>
          </form>

          {/* Live Output + Humanizer AI-Tell Audit Panel */}
          {result && audit ? (
            <section
              aria-label="LinkedIn skill output and humanizer audit"
              className="studio-panel grid gap-4 p-4"
            >
              {/* Humanizer AI-Tell Audit Header */}
              <div className="grid gap-3 rounded-[8px] border border-border bg-surface-sunken p-3.5 md:grid-cols-3">
                {/* Score */}
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                    Humanizer Audit Score
                  </span>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold tabular-nums text-heading">
                      {audit.score}
                      <span className="text-xs font-normal text-muted-foreground">/100</span>
                    </span>
                    <span
                      className={cn(
                        'studio-pill',
                        audit.passed
                          ? 'border-primary/25 bg-success-soft text-success-text'
                          : 'border-eclaircie/50 bg-warning-soft text-warning-text',
                      )}
                    >
                      <span
                        className={cn(
                          'studio-pill-dot',
                          audit.passed
                            ? 'bg-[var(--studio-green)]'
                            : 'bg-[var(--studio-amber)]',
                        )}
                        aria-hidden="true"
                      />
                      <span>{audit.passed ? 'Humanized Pass' : 'Needs Polish'}</span>
                    </span>
                  </div>
                </div>

                {/* Character Sweet Spot Meter */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    <span>Length vs 900-1,300 Sweet Spot</span>
                    <span
                      className={cn(
                        'font-semibold tabular-nums',
                        sweetSpotOk ? 'text-[var(--studio-green)]' : 'text-[var(--studio-amber)]',
                      )}
                    >
                      {audit.char_count} chars
                    </span>
                  </div>
                  <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                    {/* Sweet spot band 900..1300 out of 1600 -> 56.25%..81.25% */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 bg-success-soft/90"
                      style={{ left: '56.25%', width: '25%' }}
                    />
                    <div
                      className={cn(
                        'relative h-full rounded-full transition-[width] duration-300',
                        sweetSpotOk ? 'bg-[var(--studio-green)]' : 'bg-[var(--studio-amber)]',
                      )}
                      style={{ width: `${charGaugePct}%` }}
                    />
                  </div>
                  <p className="font-mono text-[10.5px] text-muted-foreground">
                    {sweetSpotOk
                      ? 'Inside optimal 900 to 1,300 char dwell band'
                      : audit.char_count < SWEET_SPOT_MIN
                        ? `${SWEET_SPOT_MIN - audit.char_count} chars under 900-1,300 band`
                        : `${audit.char_count - SWEET_SPOT_MAX} chars over 900-1,300 band`}
                  </p>
                </div>

                {/* AI Tells Stripped */}
                <div className="min-w-0 space-y-1.5">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    AI Tells Stripped ({audit.tells_removed.length})
                  </span>
                  {audit.tells_removed.length === 0 ? (
                    <p className="text-xs text-success-text">
                      Zero synthetic AI tells detected in output.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {audit.tells_removed.map((tell) => (
                        <span
                          key={tell}
                          className="inline-flex max-w-full items-center rounded-[5px] border border-eclaircie/40 bg-warning-soft/70 px-1.5 py-0.5 font-mono text-[10px] leading-snug text-warning-text line-through whitespace-normal break-words"
                        >
                          {tell}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Hook Used & Queued Outbox Callout */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.hook_used ? (
                    <span className="studio-pill">
                      <MessageSquareText className="size-3 text-primary" aria-hidden="true" />
                      <span>Hook: {result.hook_used}</span>
                    </span>
                  ) : null}
                  {result.queued_draft_id ? (
                    <Link
                      to="/gtm/outbound"
                      className="studio-pill studio-press border-primary/30 bg-success-soft text-success-text hover:border-primary"
                    >
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      <span>Queued in LinkedIn &amp; Outreach ({result.queued_draft_id.slice(0, 10)})</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopyText(result.output_markdown, 'post')}
                  className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
                >
                  {copiedPost ? (
                    <Check className="size-3.5 text-[var(--studio-green)]" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span>{copiedPost ? 'Copied' : 'Copy Output'}</span>
                </button>
              </div>

              {/* Generated Output Markdown */}
              <div className="rounded-[8px] border border-border bg-card p-4">
                <pre className="whitespace-pre-wrap font-sans text-[13.5px] leading-relaxed text-foreground">
                  {result.output_markdown}
                </pre>
              </div>

              {/* Extracted First-Comment Link Box */}
              {result.first_comment_link ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-primary/25 bg-success-soft/50 px-3.5 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <Link2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-semibold text-heading">
                        First-Comment Link Extracted (kept out of post body)
                      </p>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {result.first_comment_link}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(result.first_comment_link!, 'comment')}
                    className="studio-press inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-heading hover:bg-surface-subtle"
                  >
                    {copiedComment ? (
                      <Check className="size-3 text-[var(--studio-green)]" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span>{copiedComment ? 'Copied' : 'Copy First Comment'}</span>
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
