import type {
  ContactRecord,
  FitDimensionBreakdown,
  GateViolation,
  ObservationRecord,
  OutboxMessageRecord,
  SkillMatch,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Radar as RadarIcon,
  Send,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FitRadar } from '@/components/gtm/FitRadar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

interface ParsedSkillPin {
  key: string;
  skillId: string;
  version?: string;
  sha256?: string;
  reasons: string[];
}

interface ParsedGateReport {
  passed: boolean;
  wordCount: number | null;
  violations: GateViolation[];
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseSkillPins(
  raw: unknown,
  routedSkills?: readonly SkillMatch[],
): ParsedSkillPin[] {
  const byId = new Map<string, SkillMatch>();
  for (const s of routedSkills ?? []) {
    byId.set(s.skill_id, s);
  }
  if (!Array.isArray(raw)) return [];
  const pins: ParsedSkillPin[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === 'string') {
      const [idAndVer, hashPart] = entry.split('#');
      const [skillId = entry, version] = (idAndVer ?? entry).split('@');
      const matched = byId.get(skillId);
      const pin: ParsedSkillPin = {
        key: `${skillId}-${i}`,
        skillId,
        reasons: matched?.match_reasons ?? [],
      };
      const resolvedVer = version ?? matched?.version;
      const resolvedHash = hashPart ?? matched?.sha256;
      if (resolvedVer) pin.version = resolvedVer;
      if (resolvedHash) pin.sha256 = resolvedHash;
      pins.push(pin);
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const skillId =
        typeof obj.skill_id === 'string'
          ? obj.skill_id
          : typeof obj.id === 'string'
            ? obj.id
            : `skill-${i}`;
      const matched = byId.get(skillId);
      const pin: ParsedSkillPin = {
        key: `${skillId}-${i}`,
        skillId,
        reasons: Array.isArray(obj.match_reasons)
          ? obj.match_reasons.filter((r): r is string => typeof r === 'string')
          : (matched?.match_reasons ?? []),
      };
      const ver = typeof obj.version === 'string' ? obj.version : matched?.version;
      const hash = typeof obj.sha256 === 'string' ? obj.sha256 : matched?.sha256;
      if (ver) pin.version = ver;
      if (hash) pin.sha256 = hash;
      pins.push(pin);
    }
  }
  return pins;
}

function parseObservationIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string');
}

function parseGateReport(raw: unknown): ParsedGateReport {
  if (!raw || typeof raw !== 'object') {
    return { passed: true, wordCount: null, violations: [] };
  }
  const obj = raw as Record<string, unknown>;
  const source =
    obj.humanizer && typeof obj.humanizer === 'object'
      ? (obj.humanizer as Record<string, unknown>)
      : obj;
  const rawViolations = Array.isArray(source.violations) ? source.violations : [];
  const violations: GateViolation[] = rawViolations
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v) => ({
      code: typeof v.code === 'string' ? v.code : 'gate_rule',
      detail: typeof v.detail === 'string' ? v.detail : 'Policy check flagged.',
      severity: v.severity === 'block' ? 'block' : 'warn',
    }));
  const passed =
    typeof source.passed === 'boolean'
      ? source.passed
      : !violations.some((v) => v.severity === 'block');
  const wordCount = typeof source.word_count === 'number' ? source.word_count : null;
  return { passed, wordCount, violations };
}

function parseFitBreakdown(raw: unknown): FitDimensionBreakdown[] {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).breakdown)
      ? ((raw as Record<string, unknown>).breakdown as unknown[])
      : [];
  return list.filter(
    (item): item is FitDimensionBreakdown =>
      Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).dimension === 'string' &&
          typeof (item as Record<string, unknown>).input === 'object',
      ),
  );
}

export interface GlassBoxPanelProps {
  message: OutboxMessageRecord;
  contact?: ContactRecord | undefined;
  observations?: readonly ObservationRecord[] | undefined;
  routedSkills?: readonly SkillMatch[] | undefined;
  liveSendEnabled?: boolean;
  busy?: boolean;
  onApprove: (args: {
    id: string;
    expected_approval_hash: string;
    review_dwell_ms: number;
  }) => Promise<void>;
  onReject: (args: { id: string; reason: string }) => Promise<void>;
  onDispatch: (args: { id: string; tenant_live_enabled: boolean }) => Promise<void>;
  className?: string;
}

/**
 * Ported Aria Glass-Box Approval companion adapted for Elephant GTM v2.
 * Surfaces exact Rain/local skills pinned, verbatim researched observations & source URLs,
 * anti-AI-tell humanizer gate checks, Cal.diy booking URL, live dwell-time telemetry,
 * and hash-pinned Approve / Reject / Dry-run-or-Live Dispatch actions.
 */
export function GlassBoxPanel({
  message,
  contact,
  observations = [],
  routedSkills = [],
  liveSendEnabled = false,
  busy = false,
  onApprove,
  onReject,
  onDispatch,
  className,
}: GlassBoxPanelProps) {
  const openedAtRef = useRef<number>(Date.now());
  const [dwellMs, setDwellMs] = useState(0);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);

  useEffect(() => {
    openedAtRef.current = Date.now();
    setDwellMs(0);
    setRejectReason('');
    setShowRejectBox(false);
    const interval = window.setInterval(() => {
      setDwellMs(Date.now() - openedAtRef.current);
    }, 250);
    return () => window.clearInterval(interval);
  }, [message.id]);

  const skillPins = useMemo(
    () => parseSkillPins(message.skill_pins_json, routedSkills),
    [message.skill_pins_json, routedSkills],
  );

  const citedObservations = useMemo(() => {
    const ids = new Set(parseObservationIds(message.observation_ids_json));
    if (ids.size === 0) return [];
    return observations.filter((obs) => ids.has(obs.id));
  }, [message.observation_ids_json, observations]);

  const gateReport = useMemo(
    () => parseGateReport(message.gate_report_json),
    [message.gate_report_json],
  );

  const fitBreakdown = useMemo(
    () => parseFitBreakdown(contact?.fit_breakdown_json),
    [contact?.fit_breakdown_json],
  );

  const hasBlock = !gateReport.passed || gateReport.violations.some((v) => v.severity === 'block');
  const fastClickWarning = dwellMs < 1000;
  const actionable = message.status === 'needs_approval' || message.status === 'draft';
  const dispatchable = message.status === 'approved';
  const dwellSeconds = (dwellMs / 1000).toFixed(1);

  async function handleApproveClick() {
    const measuredDwell = Math.max(dwellMs, Date.now() - openedAtRef.current);
    await onApprove({
      id: message.id,
      expected_approval_hash: message.approval_hash,
      review_dwell_ms: measuredDwell,
    });
  }

  async function handleRejectSubmit() {
    const reason = rejectReason.trim() || 'Needs stronger verbatim personalization';
    await onReject({ id: message.id, reason });
    setShowRejectBox(false);
  }

  return (
    <section
      aria-label="Glass-Box approval inspector"
      className={cn(
        'space-y-5 rounded-3xl border border-primary/25 bg-card p-6 shadow-(--shadow-card)',
        className,
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Glass-Box Approval
          </p>
          <h3 className="mt-1 text-lg font-semibold text-heading">
            {message.subject || `${message.channel} outreach draft`}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                aria-hidden="true"
              />
              To: <span className="font-medium text-foreground">{message.recipient_canonical}</span>
            </span>
            <span>·</span>
            <span>
              Channel: <span className="font-mono uppercase">{message.channel}</span>
            </span>
            <span>·</span>
            <span className="font-mono">Step #{message.step_number}</span>
            <span>·</span>
            <span>
              Hash{' '}
              <code className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[0.7rem]">
                {message.approval_hash.slice(0, 12)}
              </code>
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={fastClickWarning ? 'warning' : 'success'} className="rounded-[6px] font-mono">
            <Clock aria-hidden="true" />
            Review dwell: {dwellSeconds}s
          </Badge>
          <Badge tone={hasBlock ? 'danger' : 'success'} className="rounded-[6px]">
            {hasBlock ? (
              <>
                <XCircle aria-hidden="true" /> Gate blocked
              </>
            ) : (
              <>
                <CheckCircle2 aria-hidden="true" /> Humanizer passed
              </>
            )}
          </Badge>
          <Badge tone="neutral" className="rounded-[6px] font-mono">
            {message.status}
          </Badge>
        </div>
      </div>

      {/* Mindful dwell-time warning */}
      {actionable && fastClickWarning ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[6px] border border-warning-text/30 bg-warning-soft px-3.5 py-2 text-xs text-warning-text"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span>
            Mindful review active ({dwellSeconds}s): inspect pinned skills and verbatim quotes for
            at least 1.0s before approving to protect review health.
          </span>
        </div>
      ) : null}

      {/* Draft message body */}
      <div className="rounded-2xl border border-border bg-background/70 p-4">
        <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Draft Copy
          {gateReport.wordCount !== null ? ` · ${gateReport.wordCount} words` : ''}
        </p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
          {message.body_text}
        </p>
        {message.booking_url ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
            <Badge tone="purple" className="rounded-[6px]">
              <Calendar aria-hidden="true" />
              Cal.diy booking link
            </Badge>
            {isSafeHttpUrl(message.booking_url) ? (
              <a
                href={message.booking_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs underline"
              >
                {message.booking_url}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="font-mono text-muted-foreground">{message.booking_url}</span>
            )}
          </div>
        ) : null}
      </div>

      {/* Anti-AI-tell Humanizer & Policy Gate Checklist */}
      <div className="space-y-2">
        <p className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Anti-AI-Tell Humanizer &amp; Policy Gate
        </p>
        {gateReport.violations.length === 0 ? (
          <div className="flex items-center gap-2 rounded-[6px] border border-success-text/20 bg-success-soft/55 px-3.5 py-2.5 text-xs font-medium text-success-text">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Zero AI-tell clichés, valid booking link host allowlist, and compliant opt-out
              signature.
            </span>
          </div>
        ) : (
          <ul className="space-y-2">
            {gateReport.violations.map((v, i) => (
              <li
                key={`${v.code}-${i}`}
                className={cn(
                  'flex items-start gap-2.5 rounded-[6px] border px-3.5 py-2 text-xs',
                  v.severity === 'block'
                    ? 'border-danger/30 bg-danger-soft text-danger'
                    : 'border-warning-text/30 bg-warning-soft text-warning-text',
                )}
              >
                {v.severity === 'block' ? (
                  <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  <strong className="font-mono font-semibold uppercase">{v.code}</strong>: {v.detail}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Pinned Rain / Local Skills + Verbatim Observations */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2.5 rounded-2xl border border-border bg-background/60 p-4">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            Pinned Rain &amp; Local Skills ({skillPins.length})
          </p>
          {skillPins.length === 0 ? (
            <p className="text-xs text-muted-foreground">No skill pins recorded on this draft.</p>
          ) : (
            <ul className="space-y-2">
              {skillPins.map((pin) => (
                <li
                  key={pin.key}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-mono font-semibold text-heading">{pin.skillId}</span>
                    <div className="flex items-center gap-1">
                      {pin.version ? (
                        <Badge tone="purple" className="rounded-[6px] font-mono">
                          v{pin.version}
                        </Badge>
                      ) : null}
                      {pin.sha256 ? (
                        <code className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[0.65rem] text-muted-foreground">
                          {pin.sha256.slice(0, 10)}
                        </code>
                      ) : null}
                    </div>
                  </div>
                  {pin.reasons.length > 0 ? (
                    <p className="mt-1 text-[0.7rem] text-muted-foreground">
                      Why routed: {pin.reasons.join(' · ')}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2.5 rounded-2xl border border-border bg-background/60 p-4">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Verbatim Evidence Cited ({citedObservations.length})
          </p>
          {citedObservations.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {parseObservationIds(message.observation_ids_json).length > 0
                ? `${parseObservationIds(message.observation_ids_json).length} observation ID(s) linked.`
                : 'No verbatim observations linked to this draft.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {citedObservations.map((obs) => (
                <li
                  key={obs.id}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="neutral" className="rounded-[6px] font-mono">
                      {obs.signal_code}
                    </Badge>
                    <span className="font-mono text-[0.7rem] text-muted-foreground">
                      {Math.round(obs.confidence * 100)}% conf
                    </span>
                  </div>
                  <blockquote className="mt-1.5 border-l-2 border-pousse pl-2.5 italic text-foreground">
                    “{obs.verbatim_quote}”
                  </blockquote>
                  {isSafeHttpUrl(obs.evidence_url) ? (
                    <a
                      href={obs.evidence_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-[0.7rem] underline"
                    >
                      Source ({obs.source_provider})
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Contact FitRadar when available */}
      {fitBreakdown.length > 0 ? (
        <div className="rounded-2xl border border-border bg-background/60 p-4">
          <p className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <RadarIcon className="size-3.5 text-primary" aria-hidden="true" />
            <span>Contact Tri-State Fit Radar</span>
            {contact ? (
              <span className="inline-flex items-center gap-1.5 font-sans normal-case tracking-normal text-heading">
                <span>·</span>
                <span
                  className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                  aria-hidden="true"
                />
                {contact.full_name}
              </span>
            ) : null}
          </p>
          <FitRadar
            breakdown={fitBreakdown}
            {...(contact ? { totalScore: contact.fit_score, label: contact.full_name } : {})}
            size={210}
          />
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {actionable ? (
            <>
              <Button
                size="sm"
                variant="primary"
                loading={busy}
                disabled={hasBlock || busy}
                onClick={() => void handleApproveClick()}
                title={hasBlock ? 'Resolve blocking humanizer violations first' : undefined}
              >
                <Check aria-hidden="true" />
                Approve Draft
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => setShowRejectBox((prev) => !prev)}
              >
                <X aria-hidden="true" />
                Reject
              </Button>
            </>
          ) : null}
          {dispatchable ? (
            <Button
              size="sm"
              variant={liveSendEnabled ? 'danger' : 'primary'}
              loading={busy}
              disabled={busy}
              onClick={() =>
                void onDispatch({
                  id: message.id,
                  tenant_live_enabled: liveSendEnabled,
                })
              }
            >
              <Send aria-hidden="true" />
              {liveSendEnabled ? 'Dispatch (Live Send)' : 'Dispatch (Dry-run)'}
            </Button>
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground">
          {liveSendEnabled
            ? 'Live sending gate enabled — real external delivery.'
            : 'Dry-run mode active — records simulated send telemetry without external delivery.'}
        </span>
      </div>

      {showRejectBox && actionable ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-danger/30 bg-danger-soft/50 p-3">
          <Input
            aria-label="Rejection reason"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejecting this draft (logged to audit trail)..."
            className="h-10 flex-1 text-sm"
          />
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={() => void handleRejectSubmit()}
          >
            Confirm Reject
          </Button>
        </div>
      ) : null}
    </section>
  );
}
