/**
 * Native A/B & Multi-Armed Bandit (UCB1) experimentation engine (#7).
 * Pure domain logic — zero platform dependencies.
 */

export type ExperimentAllocationMode = 'ab_even' | 'bandit_ucb1';

export interface ExperimentVariantMetrics {
  id: string;
  variantKey: string;
  label: string;
  weight: number;
  configJson: Record<string, unknown>;
  impressions: number;
  conversions: number;
}

export interface VariantLiftReport {
  id: string;
  variantKey: string;
  label: string;
  impressions: number;
  conversions: number;
  conversionRate: number;
  liftVsControlPct: number | null;
  confidencePct: number | null;
  ucb1Score: number;
}

/** Deterministic FNV-1a 32-bit hash for sticky visitor bucketing in A/B mode. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Standard normal CDF approximation (Abramowitz & Stegun 7.1.26) for two-proportion z-test confidence. */
function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
    Math.exp(-x * x);
  const cdf = 1 - 0.5 * poly;
  return z >= 0 ? cdf : 1 - cdf;
}

/** Computes UCB1 score for a bandit arm: empirical conversion rate + exploration bonus. */
export function computeUcb1Score(
  impressions: number,
  conversions: number,
  totalImpressions: number,
): number {
  if (impressions <= 0) return Number.POSITIVE_INFINITY;
  const mean = Math.min(1, Math.max(0, conversions / impressions));
  const total = Math.max(totalImpressions, impressions, 1);
  return mean + Math.sqrt((2 * Math.log(total + 1)) / impressions);
}

/**
 * Selects which variant to serve for an incoming visitor.
 * - If `winnerVariantId` is set (completed experiment), always serves the winner.
 * - `ab_even`: deterministic weighted bucket based on `visitorSeed`.
 * - `bandit_ucb1`: Upper Confidence Bound 1 — explores under-sampled arms then routes traffic to highest-converting arm.
 */
export function selectExperimentVariant(
  options: {
    allocationMode: ExperimentAllocationMode;
    winnerVariantId?: string | null;
    visitorSeed: string;
  },
  variants: readonly ExperimentVariantMetrics[],
): ExperimentVariantMetrics {
  if (variants.length === 0) {
    throw new Error('Experiment must have at least one variant');
  }
  if (options.winnerVariantId) {
    const winner = variants.find((v) => v.id === options.winnerVariantId);
    if (winner) return winner;
  }
  if (variants.length === 1) return variants[0]!;

  if (options.allocationMode === 'bandit_ucb1') {
    const totalImpressions = variants.reduce((sum, v) => sum + Math.max(0, v.impressions), 0);
    let best = variants[0]!;
    let bestScore = -1;
    for (const variant of variants) {
      const score = computeUcb1Score(variant.impressions, variant.conversions, totalImpressions);
      if (score > bestScore) {
        bestScore = score;
        best = variant;
      }
    }
    return best;
  }

  // ab_even: weighted deterministic assignment
  const totalWeight = variants.reduce((sum, v) => sum + Math.max(1, v.weight), 0);
  const bucket = fnv1a(options.visitorSeed) % totalWeight;
  let cumulative = 0;
  for (const variant of variants) {
    cumulative += Math.max(1, variant.weight);
    if (bucket < cumulative) return variant;
  }
  return variants[variants.length - 1]!;
}

/** Builds conversion rates, lift over control (variant 0), two-sided statistical confidence, and UCB1 scores. */
export function computeVariantLift(
  variants: readonly ExperimentVariantMetrics[],
): VariantLiftReport[] {
  const totalImpressions = variants.reduce((sum, v) => sum + Math.max(0, v.impressions), 0);
  const control = variants[0];
  const controlRate =
    control && control.impressions > 0 ? control.conversions / control.impressions : 0;

  return variants.map((variant, index) => {
    const rate = variant.impressions > 0 ? variant.conversions / variant.impressions : 0;
    const ucb1Score = computeUcb1Score(variant.impressions, variant.conversions, totalImpressions);

    let liftVsControlPct: number | null = null;
    let confidencePct: number | null = null;

    if (index > 0 && control && control.impressions > 0 && variant.impressions > 0) {
      if (controlRate > 0) {
        liftVsControlPct = Math.round(((rate - controlRate) / controlRate) * 1000) / 10;
      } else if (rate > 0) {
        liftVsControlPct = 100;
      } else {
        liftVsControlPct = 0;
      }

      const pooled =
        (control.conversions + variant.conversions) / (control.impressions + variant.impressions);
      const se = Math.sqrt(
        pooled * (1 - pooled) * (1 / control.impressions + 1 / variant.impressions),
      );
      if (se > 0) {
        const z = Math.abs(rate - controlRate) / se;
        const pTwoSided = 2 * (1 - normalCdf(z));
        confidencePct = Math.round((1 - pTwoSided) * 1000) / 10;
      } else {
        confidencePct = 0;
      }
    }

    return {
      id: variant.id,
      variantKey: variant.variantKey,
      label: variant.label,
      impressions: variant.impressions,
      conversions: variant.conversions,
      conversionRate: Math.round(rate * 10000) / 100,
      liftVsControlPct,
      confidencePct,
      ucb1Score: Number.isFinite(ucb1Score) ? Math.round(ucb1Score * 1000) / 1000 : 999,
    };
  });
}
