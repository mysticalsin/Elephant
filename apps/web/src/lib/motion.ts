/**
 * Elephant Global Luxury Motion Language & Physics Engine.
 *
 * Enforces all 10 motion rules through strict TypeScript contracts and
 * deterministic physics math (zero Math.random(), GPU transform/opacity only):
 *   1. Entrances: scale(0.97) + opacity 0 -> scale(1) + opacity 1, 280-340ms ease-out
 *   2. Press feedback: 0.97 default, 0.96 large buttons, 140-160ms ease-out
 *   3. Error states: translateX [0, -10, 10, -6, 6, -3, 0] over 360ms + visual error styling
 *   4. Directional navigation: forward enters from right (+1), back from left (-1)
 *   5. Smooth height: auto via interpolate-size: allow-keywords + measured ease/spring
 *   6. GPU movement: transform and opacity only (never top/left/right/bottom/width)
 *   7. Theme switching: .theme-switching instant transition freeze
 *   8. Tooltips: 240ms initial delay -> 0ms instant while warm
 *   9. Flicks & drags: pointer velocity handoff to weighted low-bounce spring
 *  10. Overscroll resistance: hyperbolic rubber-band damping + spring return
 */

export type TravelDirection = 1 | -1;

export type LuxuryEaseTuple = readonly [number, number, number, number];

export interface LuxurySpringConfig {
  readonly type: 'spring';
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
  readonly restDelta: number;
  readonly restSpeed: number;
}

/** Primary calm luxury ease-out curve: cubic-bezier(0.22, 1, 0.36, 1). */
export const LUXURY_EASE: LuxuryEaseTuple = [0.22, 1, 0.36, 1] as const;

export const LUXURY_EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)' as const;

/** Exact duration tokens in milliseconds (all within specified bounds). */
export const LUXURY_DURATIONS = {
  enterFastMs: 280,
  enterMs: 310,
  enterSlowMs: 340,
  pressMs: 150,
  shakeMs: 360,
  tooltipInitialDelayMs: 240,
  tooltipWarmWindowMs: 450,
} as const;

/** Entrance starting scale (never 0, always 0.97). */
export const LUXURY_ENTER_SCALE = 0.97 as const;

/** Tactile active press micro-scales. */
export const LUXURY_PRESS_SCALE = {
  default: 0.97,
  large: 0.96,
} as const;

/** Exact validation error horizontal shake sequence in pixels over 360ms. */
export const ERROR_SHAKE_KEYFRAMES = [0, -10, 10, -6, 6, -3, 0] as const;

export const ERROR_SHAKE_TIMES = [0, 0.16, 0.33, 0.5, 0.66, 0.83, 1] as const;

/**
 * Soft, slightly weighted springs with high damping ratio (~0.88-0.94) so motion
 * feels quiet, inevitable, and physical rather than bouncy or playful.
 */
export const LUXURY_SPRING: LuxurySpringConfig = {
  type: 'spring',
  stiffness: 320,
  damping: 33,
  mass: 0.95,
  restDelta: 0.001,
  restSpeed: 0.01,
};

export const WEIGHTED_SPRING: LuxurySpringConfig = {
  type: 'spring',
  stiffness: 260,
  damping: 29,
  mass: 1.05,
  restDelta: 0.001,
  restSpeed: 0.01,
};

export const RUBBER_BAND_SPRING: LuxurySpringConfig = {
  type: 'spring',
  stiffness: 340,
  damping: 35,
  mass: 0.9,
  restDelta: 0.001,
  restSpeed: 0.01,
};

/**
 * Deterministic organic non-uniform stagger calculator.
 * Timing is never uniform: each step varies gently between 22ms and 38ms
 * using a deterministic harmonic jitter (no Math.random()) so staggered lists
 * feel human and calm while remaining strictly monotonically increasing.
 */
const ORGANIC_STEP_DELTAS_MS = [24, 34, 28, 38, 22, 32, 26, 36] as const;

export function organicStaggerMs(index: number, maxTotalMs = 260): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  const clampedIndex = Math.floor(index);
  let total = 0;
  for (let i = 0; i < clampedIndex; i += 1) {
    const step = ORGANIC_STEP_DELTAS_MS[i % ORGANIC_STEP_DELTAS_MS.length] ?? 28;
    total += step;
  }
  return Math.min(total, maxTotalMs);
}

/**
 * Standard luxury entrance transition (280-340ms ease-out + optional organic stagger).
 */
export function luxuryEnterTransition(index = 0, durationMs: number = LUXURY_DURATIONS.enterMs) {
  const safeDurationMs = Math.min(
    LUXURY_DURATIONS.enterSlowMs,
    Math.max(LUXURY_DURATIONS.enterFastMs, durationMs),
  );
  return {
    duration: safeDurationMs / 1000,
    delay: organicStaggerMs(index) / 1000,
    ease: LUXURY_EASE,
  };
}

/**
 * Rule 1 entrance initial & target states: scale(0.97) + opacity 0 -> scale(1) + opacity 1.
 */
export const LUXURY_ENTRANCE_INITIAL = {
  opacity: 0,
  scale: LUXURY_ENTER_SCALE,
} as const;

export const LUXURY_ENTRANCE_ANIMATE = {
  opacity: 1,
  scale: 1,
} as const;

/**
 * Rule 4 directional travel calculator for ordered tabs, steppers, and multi-step flows.
 * Returns +1 when moving forward (next enters from right) and -1 when moving back (from left).
 */
export function computeTravelDirection<T>(
  orderedKeys: readonly T[],
  previousKey: T,
  nextKey: T,
): TravelDirection {
  const prevIdx = orderedKeys.indexOf(previousKey);
  const nextIdx = orderedKeys.indexOf(nextKey);
  if (prevIdx === -1 || nextIdx === -1) return 1;
  return nextIdx >= prevIdx ? 1 : -1;
}

/**
 * Rule 4 directional slide variants combining scale(0.97) entrance with directional travel.
 * Never a pure cross-fade: forward slides from +distancePx, backward from -distancePx.
 */
export function directionalSlideVariants(distancePx = 28) {
  const offset = Math.max(12, Math.min(64, Math.abs(distancePx)));
  return {
    enter: (direction: TravelDirection) => ({
      opacity: 0,
      scale: LUXURY_ENTER_SCALE,
      x: direction > 0 ? offset : -offset,
    }),
    center: {
      opacity: 1,
      scale: 1,
      x: 0,
    },
    exit: (direction: TravelDirection) => ({
      opacity: 0,
      scale: LUXURY_ENTER_SCALE,
      x: direction > 0 ? -Math.round(offset * 0.72) : Math.round(offset * 0.72),
    }),
  };
}

/**
 * Rule 10 progressive overscroll / boundary resistance (hyperbolic rubber-band law).
 *
 * Formula (verified formally in Z3 SMT-LIB2 THEOREM_6_RUBBER_BAND_RESISTANCE_LAW):
 *   f(d, D, c) = sign(d) * (|d| * c * D) / (D + c * |d|)
 *
 * Guarantees for all finite d != 0, D > 0, 0 < c <= 1:
 *   - 0 < |f(d, D, c)| < |d|  (always resists pulling progressively)
 *   - |f(d, D, c)| < D        (strictly bounded asymptotic ceiling)
 *   - strictly increasing in |d| (smooth physical pull feel)
 */
export function rubberBandOffset(
  overscrollPx: number,
  dimensionPx: number,
  constant = 0.55,
): number {
  if (!Number.isFinite(overscrollPx) || !Number.isFinite(dimensionPx) || !Number.isFinite(constant)) {
    return 0;
  }
  if (overscrollPx === 0 || dimensionPx <= 0 || constant <= 0) return 0;
  const c = Math.min(1, constant);
  const sign = overscrollPx < 0 ? -1 : 1;
  const absD = Math.abs(overscrollPx);
  return sign * ((absD * c * dimensionPx) / (dimensionPx + c * absD));
}

/**
 * Rule 9 flick momentum projection: projects pointer-release velocity (px/s) into
 * a natural target travel distance handed off to a weighted spring.
 */
export function projectFlickDelta(velocityPxPerSec: number, deceleration = 0.996): number {
  if (!Number.isFinite(velocityPxPerSec) || Math.abs(velocityPxPerSec) < 25) return 0;
  const d = Math.min(0.999, Math.max(0.9, deceleration));
  const velocityPxPerMs = velocityPxPerSec / 1000;
  const raw = (velocityPxPerMs * d) / (1 - d);
  // Clamp extreme trackpad spikes to a refined maximum glide
  return Math.max(-1400, Math.min(1400, raw));
}

/**
 * Computes the damping ratio zeta = damping / (2 * sqrt(stiffness * mass)) of a spring.
 * Luxury springs stay near critical damping (0.80 <= zeta <= 1.05): weighted, quiet, zero playfulness.
 */
export function springDampingRatio(spring: Pick<LuxurySpringConfig, 'stiffness' | 'damping' | 'mass'>): number {
  if (spring.stiffness <= 0 || spring.mass <= 0) return 1;
  return spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
