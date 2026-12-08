import type { AnalyticsOverviewResponse } from '@vision/gtm-contract';
import { Calculator, Info, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/cn';

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}

interface AssumptionControlProps {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  formatted: string;
  onChange: (value: number) => void;
}

function AssumptionSlider({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  formatted,
  onChange,
}: AssumptionControlProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <label htmlFor={id} className="font-medium text-foreground">
          {label}
        </label>
        <span className="shrink-0 font-mono font-semibold tabular-nums text-heading">
          {formatted}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-valuetext={formatted}
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export interface RoiCalculatorProps {
  overview?: AnalyticsOverviewResponse | undefined;
  className?: string;
}

/**
 * Ported Aria Trust & ROI Proof Calculator adapted for Elephant GTM v2.
 * Uses only real verified send/meeting/SQL counts from `ExecRoiSummary` (never mixes
 * simulated dry-run volume into real ROI) multiplied by buyer-editable assumptions.
 */
export function RoiCalculator({ overview, className }: RoiCalculatorProps) {
  const [mathOpen, setMathOpen] = useState(false);

  const [hourlyCost, setHourlyCost] = useState(75);
  const [hoursPerSend, setHoursPerSend] = useState(0.25);
  const [hoursPerReply, setHoursPerReply] = useState(0.5);
  const [hoursPerMeeting, setHoursPerMeeting] = useState(1.5);
  const [monthlyPlatformCost, setMonthlyPlatformCost] = useState(1200);

  const roi = overview?.exec_roi;
  const realSends = roi?.real_sends ?? 0;
  const realPositiveReplies = roi?.real_positive_replies ?? 0;
  const realMeetings = roi?.real_meetings_booked ?? 0;
  const realSqls = roi?.real_stage2_sqls ?? 0;
  const simulatedSends = roi?.simulated_sends ?? 0;
  const realWonRevenueUsd = (roi?.real_won_revenue_minor ?? 0) / 100;
  const realApiCostUsd = (roi?.real_cost_microcents ?? 0) / 100_000_000;

  const hoursSaved =
    realSends * hoursPerSend +
    realPositiveReplies * hoursPerReply +
    realMeetings * hoursPerMeeting;
  const laborSaving = hoursSaved * hourlyCost;
  const annualizedSaving = laborSaving * 12 + realWonRevenueUsd;
  const annualizedCost = Math.max(1, monthlyPlatformCost * 12 + realApiCostUsd * 12);
  const computedMultiple = annualizedSaving / annualizedCost;
  const barMax = Math.max(annualizedCost, annualizedSaving, 1);

  return (
    <section
      aria-label="Executive ROI Calculator"
      className={cn(
        'space-y-6 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-primary">
            <Calculator className="size-3.5" aria-hidden="true" />
            Executive ROI Proof
          </p>
          <h3 className="mt-1 text-lg font-semibold text-heading">
            Real-Send Return Calculator (Auditable)
          </h3>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            Every figure below multiplies real verified sends, replies, and booked meetings by your
            team&apos;s assumptions. Simulated dry-run sends ({simulatedSends}) are strictly excluded.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setMathOpen(true)}>
          <Info aria-hidden="true" />
          How we counted
        </Button>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
        <div className="space-y-4">
          <AssumptionSlider
            id="roi-hourly-cost"
            label="GTM rep fully-loaded hourly cost"
            hint="Blended SDR / AE hourly cost."
            value={hourlyCost}
            min={25}
            max={200}
            step={5}
            formatted={`${formatUsd(hourlyCost)}/hr`}
            onChange={setHourlyCost}
          />
          <AssumptionSlider
            id="roi-hours-send"
            label="Hours saved per researched real send"
            hint={`Applied to ${realSends} real verified send(s) (excludes ${simulatedSends} dry-run).`}
            value={hoursPerSend}
            min={0.05}
            max={1}
            step={0.05}
            formatted={`${hoursPerSend.toFixed(2)} hr`}
            onChange={setHoursPerSend}
          />
          <AssumptionSlider
            id="roi-hours-reply"
            label="Hours saved per qualified positive reply"
            hint={`Applied to ${realPositiveReplies} real positive reply(ies).`}
            value={hoursPerReply}
            min={0.1}
            max={2}
            step={0.1}
            formatted={`${hoursPerReply.toFixed(2)} hr`}
            onChange={setHoursPerReply}
          />
          <AssumptionSlider
            id="roi-hours-meeting"
            label="Hours saved per Cal.diy booked meeting"
            hint={`Applied to ${realMeetings} booked meeting(s).`}
            value={hoursPerMeeting}
            min={0.25}
            max={4}
            step={0.25}
            formatted={`${hoursPerMeeting.toFixed(2)} hr`}
            onChange={setHoursPerMeeting}
          />
          <AssumptionSlider
            id="roi-monthly-cost"
            label="Assumed monthly platform investment"
            hint="Adjust to match your deployment cost."
            value={monthlyPlatformCost}
            min={200}
            max={10000}
            step={100}
            formatted={`${formatUsd(monthlyPlatformCost)}/mo`}
            onChange={setMonthlyPlatformCost}
          />
        </div>

        <div className="flex flex-col justify-between gap-5">
          <div className="rounded-3xl border border-primary/20 bg-accent/40 p-6 text-center">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-primary">
              <Sparkles className="size-3.5" aria-hidden="true" />
              Computed Annualized Multiple
            </p>
            <p className="mt-2 text-5xl font-bold tabular-nums text-heading">
              {computedMultiple.toFixed(1)}×
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {formatUsd(annualizedSaving)} estimated annual value vs. {formatUsd(annualizedCost)}{' '}
              annual cost
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <Badge tone="success">{realMeetings} Meetings</Badge>
              <Badge tone="purple">{realSqls} Stage-2 SQLs</Badge>
              <Badge tone="neutral">{formatUsd(realWonRevenueUsd)} Won Revenue</Badge>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-border bg-background/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Annual Cost vs. Computed Annual Value
            </p>
            <div className="space-y-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Assumed annual cost</span>
                  <span className="font-mono font-semibold text-heading">
                    {formatUsd(annualizedCost)}
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-muted-foreground/60 transition-[width] duration-300"
                    style={{ width: `${Math.min(100, (annualizedCost / barMax) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Computed annual value</span>
                  <span className="font-mono font-semibold text-primary">
                    {formatUsd(annualizedSaving)}
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300"
                    style={{ width: `${Math.min(100, (annualizedSaving / barMax) * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <Dialog open={mathOpen} onOpenChange={setMathOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>How we counted ROI</DialogTitle>
            <DialogDescription>
              Auditable real-only telemetry counts from GTM Core. Dry-run sends are never included.
            </DialogDescription>
          </DialogHeader>
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Real verified sends</dt>
              <dd className="font-mono font-semibold">{realSends}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Simulated (dry-run) sends excluded</dt>
              <dd className="font-mono text-muted-foreground">{simulatedSends}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Real positive replies</dt>
              <dd className="font-mono font-semibold">{realPositiveReplies}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Real meetings booked</dt>
              <dd className="font-mono font-semibold">{realMeetings}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Real won revenue</dt>
              <dd className="font-mono font-semibold">{formatUsd(realWonRevenueUsd)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Hours saved (period)</dt>
              <dd className="font-mono font-semibold">{hoursSaved.toFixed(2)} hrs</dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>
    </section>
  );
}
