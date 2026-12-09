import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import {
  DirectionalView,
  ErrorShakeField,
  LuxuryEntrance,
  SmoothDisclosure,
} from '@/components/ui/motion-primitives';
import {
  resetTooltipWarmState,
  StudioTooltip,
  StudioTooltipProvider,
} from '@/components/ui/tooltip';
import {
  computeTravelDirection,
  directionalSlideVariants,
  ERROR_SHAKE_KEYFRAMES,
  LUXURY_DURATIONS,
  LUXURY_EASE,
  LUXURY_ENTER_SCALE,
  LUXURY_PRESS_SCALE,
  LUXURY_SPRING,
  organicStaggerMs,
  projectFlickDelta,
  RUBBER_BAND_SPRING,
  rubberBandOffset,
  springDampingRatio,
  WEIGHTED_SPRING,
} from '@/lib/motion';
import { runWithInstantThemeSwitch, THEME_SWITCHING_CLASS } from '@/lib/theme';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(webRoot, '..', '..');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('Global Luxury Motion System (All 10 Exact Rules)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetTooltipWarmState();
    document.documentElement.classList.remove(THEME_SWITCHING_CLASS);
  });

  it('Rule 1 (Entrances): enforces scale(0.97) + opacity 0 -> scale(1) + opacity 1 over 280-340ms luxury ease-out', () => {
    expect(LUXURY_ENTER_SCALE).toBe(0.97);
    expect(LUXURY_DURATIONS.enterMs).toBeGreaterThanOrEqual(280);
    expect(LUXURY_DURATIONS.enterMs).toBeLessThanOrEqual(340);
    expect(LUXURY_EASE).toEqual([0.22, 1, 0.36, 1]);

    const tokens = readFileSync(join(webRoot, 'src/styles/tokens.css'), 'utf8');
    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');

    expect(tokens).toContain('--ease-luxury: cubic-bezier(0.22, 1, 0.36, 1)');
    expect(tokens).toContain('--dur-enter: 310ms');
    expect(globals).toContain('@keyframes studio-enter');
    expect(globals).toContain('transform: scale(0.97)');
    expect(globals).not.toMatch(/scale\(\s*0(?:\.0+)?\s*\)/);

    render(
      <LuxuryEntrance index={1}>
        <span>Executive surface</span>
      </LuxuryEntrance>,
    );
    const node = screen.getByText('Executive surface').closest('[data-luxury-entrance="true"]');
    expect(node).not.toBeNull();
  });

  it('Rule 2 (Press feedback): applies tactile 0.97 active scale (0.96 on large buttons) over 140-160ms ease-out', () => {
    expect(LUXURY_PRESS_SCALE.default).toBe(0.97);
    expect(LUXURY_PRESS_SCALE.large).toBe(0.96);
    expect(LUXURY_DURATIONS.pressMs).toBeGreaterThanOrEqual(140);
    expect(LUXURY_DURATIONS.pressMs).toBeLessThanOrEqual(160);

    const { rerender } = render(<Button>Standard action</Button>);
    const stdBtn = screen.getByRole('button', { name: 'Standard action' });
    expect(stdBtn.className).toContain('active:scale-[0.97]');
    expect(stdBtn.className).toContain('duration-150');

    rerender(<Button size="lg">Primary launch</Button>);
    const lgBtn = screen.getByRole('button', { name: 'Primary launch' });
    expect(lgBtn.className).toContain('active:scale-[0.96]');

    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');
    expect(globals).toContain('.studio-press:active:not(:disabled)');
    expect(globals).toContain('transform: scale(0.97)');
    expect(globals).toContain('.studio-press-lg:active:not(:disabled)');
    expect(globals).toContain('transform: scale(0.96)');
  });

  it('Rule 3 (Error states): shakes along exact [0, -10, 10, -6, 6, -3, 0] over 360ms with danger framing', () => {
    expect(ERROR_SHAKE_KEYFRAMES).toEqual([0, -10, 10, -6, 6, -3, 0]);
    expect(LUXURY_DURATIONS.shakeMs).toBe(360);

    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');
    expect(globals).toContain('@keyframes studio-error-shake');
    for (const stop of ['-10px', '10px', '-6px', '6px', '-3px']) {
      expect(globals).toContain(`translateX(${stop})`);
    }

    const { rerender } = render(
      <ErrorShakeField shakeKey={0} invalid={false}>
        <input aria-label="Passcode" />
      </ErrorShakeField>,
    );
    const wrapper = screen.getByLabelText('Passcode').closest('[data-error-shake]');
    expect(wrapper?.getAttribute('data-error-shake')).toBe('idle');
    expect(wrapper?.getAttribute('data-invalid')).toBe('false');

    rerender(
      <ErrorShakeField shakeKey={1} invalid={true}>
        <input aria-label="Passcode" />
      </ErrorShakeField>,
    );
    expect(wrapper?.getAttribute('data-error-shake')).toBe('active');
    expect(wrapper?.getAttribute('data-invalid')).toBe('true');
    expect(wrapper?.className).toContain('ring-danger/25');
  });

  it('Rule 4 (Directional navigation): slides forward from right (+x) and back from left (-x), never pure cross-fade', () => {
    const steps = ['bridge', 'marketing', 'sales', 'closing'] as const;
    expect(computeTravelDirection(steps, 'bridge', 'sales')).toBe(1);
    expect(computeTravelDirection(steps, 'closing', 'marketing')).toBe(-1);

    const variants = directionalSlideVariants(32);
    const forwardEnter = variants.enter(1);
    const backEnter = variants.enter(-1);
    expect(forwardEnter.x).toBeGreaterThan(0);
    expect(backEnter.x).toBeLessThan(0);
    expect(forwardEnter.scale).toBe(0.97);
    expect(backEnter.scale).toBe(0.97);

    const { rerender } = render(
      <DirectionalView viewKey="bridge" direction={1}>
        <div>Bridge Lens</div>
      </DirectionalView>,
    );
    const stage = screen.getByText('Bridge Lens').closest('[data-directional-stage]');
    expect(stage?.getAttribute('data-travel-direction')).toBe('forward');

    rerender(
      <DirectionalView viewKey="marketing" direction={-1}>
        <div>Marketing Lens</div>
      </DirectionalView>,
    );
    expect(stage?.getAttribute('data-travel-direction')).toBe('backward');
  });

  it('Rule 5 (Height / Accordion): enables interpolate-size: allow-keywords and SmoothDisclosure height expansion', () => {
    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');
    expect(globals).toContain('interpolate-size: allow-keywords');

    const { rerender } = render(
      <SmoothDisclosure open={false}>
        <p>Hidden attribution breakdown</p>
      </SmoothDisclosure>,
    );
    const disclosure = screen
      .getByText('Hidden attribution breakdown')
      .closest('[data-smooth-disclosure]');
    expect(disclosure?.getAttribute('data-smooth-disclosure')).toBe('closed');
    expect(disclosure?.getAttribute('aria-hidden')).toBe('true');

    rerender(
      <SmoothDisclosure open={true}>
        <p>Hidden attribution breakdown</p>
      </SmoothDisclosure>,
    );
    expect(disclosure?.getAttribute('data-smooth-disclosure')).toBe('open');
    expect(disclosure?.getAttribute('aria-hidden')).toBe('false');
  });

  it('Rule 6 (Movement performance): static AST plugin guards against scale: 0 entrances and layout position animations', () => {
    const pluginSrc = readFileSync(
      join(repoRoot, 'scripts/factory/eslint-elephant-plugin.mjs'),
      'utf8',
    );
    const eslintCfg = readFileSync(join(repoRoot, 'eslint.config.js'), 'utf8');
    expect(pluginSrc).toContain('no-janky-motion-properties');
    expect(eslintCfg).toContain("'elephant/no-janky-motion-properties': 'error'");
  });

  it('Rule 7 (Theme / Mode switching): freezes transitions with .theme-switching during switch and re-enables after paint', () => {
    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');
    expect(globals).toContain('.theme-switching');
    expect(globals).toContain('transition: none !important');

    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    let hadFreezeDuringMutation = false;
    runWithInstantThemeSwitch(() => {
      hadFreezeDuringMutation = document.documentElement.classList.contains(THEME_SWITCHING_CLASS);
      document.documentElement.classList.add('dark');
    });

    expect(hadFreezeDuringMutation).toBe(true);
    expect(document.documentElement.classList.contains(THEME_SWITCHING_CLASS)).toBe(true);

    // Flush double rAF release
    while (rafQueue.length > 0) {
      const cb = rafQueue.shift();
      cb?.(16);
    }

    expect(document.documentElement.classList.contains(THEME_SWITCHING_CLASS)).toBe(false);
    document.documentElement.classList.remove('dark');
  });

  it('Rule 8 (Tooltips): delays first tooltip by 240ms, then opens subsequent tooltips instantly (0ms) while warm', () => {
    vi.useFakeTimers();

    render(
      <StudioTooltipProvider>
        <div>
          <StudioTooltip content="First metric explanation">
            <button type="button">Metric A</button>
          </StudioTooltip>
          <StudioTooltip content="Second metric explanation">
            <button type="button">Metric B</button>
          </StudioTooltip>
        </div>
      </StudioTooltipProvider>,
    );

    const btnA = screen.getByRole('button', { name: 'Metric A' });
    const btnB = screen.getByRole('button', { name: 'Metric B' });

    // Hover first button: should NOT open immediately or at 150ms
    fireEvent.pointerEnter(btnA);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();

    // Advance past 240ms delay: first tooltip appears
    act(() => {
      vi.advanceTimersByTime(110);
    });
    const firstTip = screen.getByRole('tooltip');
    expect(firstTip).toHaveTextContent('First metric explanation');
    expect(firstTip.getAttribute('data-tooltip-warm')).toBe('delayed');

    // Move directly to second control: opens INSTANTLY (0ms, no timer advance needed!)
    fireEvent.pointerLeave(btnA);
    fireEvent.pointerEnter(btnB);
    const secondTip = screen.getByRole('tooltip');
    expect(secondTip).toHaveTextContent('Second metric explanation');
    expect(secondTip.getAttribute('data-tooltip-warm')).toBe('instant');

    // Leave and wait beyond warm grace window (450ms): cools back to delayed mode
    fireEvent.pointerLeave(btnB);
    act(() => {
      vi.advanceTimersByTime(520);
    });
    fireEvent.pointerEnter(btnA);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('Rule 9 (Flicks & weighted springs): projects velocity smoothly with deadzone/ceiling and keeps springs quiet & weighted', () => {
    // All luxury springs must sit near critical damping (weighted, never playful/bouncy)
    for (const spring of [LUXURY_SPRING, WEIGHTED_SPRING, RUBBER_BAND_SPRING]) {
      const zeta = springDampingRatio(spring);
      expect(zeta).toBeGreaterThanOrEqual(0.8);
      expect(zeta).toBeLessThanOrEqual(1.05);
    }

    // Deterministic 200-trial property test on flick momentum projection
    expect(projectFlickDelta(0)).toBe(0);
    expect(projectFlickDelta(20)).toBe(0);
    expect(projectFlickDelta(-20)).toBe(0);

    for (let i = 1; i <= 200; i += 1) {
      const v = i * 45;
      const pos = projectFlickDelta(v);
      const neg = projectFlickDelta(-v);
      expect(pos).toBeGreaterThan(0);
      expect(pos).toBeLessThanOrEqual(1400);
      expect(neg).toBe(-pos);
    }
  });

  it('Rule 10 & Organic Stagger: rubberBandOffset satisfies hyperbolic laws across 200 trials and stagger is organic & non-uniform', () => {
    // 200-trial deterministic property test matching formal Z3 THEOREM_6_RUBBER_BAND_RESISTANCE_LAW
    for (let i = 1; i <= 200; i += 1) {
      const d1 = i * 3.7;
      const d2 = d1 + 12.5;
      const dim = 220 + (i % 7) * 60;
      const c = 0.35 + ((i % 6) / 10);

      const f1 = rubberBandOffset(d1, dim, c);
      const f2 = rubberBandOffset(d2, dim, c);
      const fNeg = rubberBandOffset(-d1, dim, c);

      // Odd symmetry
      expect(fNeg).toBeCloseTo(-f1, 10);
      // Progressive resistance: 0 < f(d1) < d1
      expect(f1).toBeGreaterThan(0);
      expect(f1).toBeLessThan(d1);
      // Strict monotonicity
      expect(f2).toBeGreaterThan(f1);
      // Bounded asymptotic ceiling: f(d2) < dim
      expect(f2).toBeLessThan(dim);
    }

    expect(rubberBandOffset(0, 300)).toBe(0);
    expect(rubberBandOffset(50, 0)).toBe(0);
    expect(rubberBandOffset(Number.NaN, 300)).toBe(0);

    // Organic non-uniform stagger (20-40ms subtle variation, strictly increasing before cap)
    const deltas = new Set<number>();
    let prev = organicStaggerMs(0);
    expect(prev).toBe(0);
    for (let idx = 1; idx <= 7; idx += 1) {
      const next = organicStaggerMs(idx);
      const delta = next - prev;
      expect(delta).toBeGreaterThanOrEqual(20);
      expect(delta).toBeLessThanOrEqual(40);
      deltas.add(delta);
      prev = next;
    }
    // Never uniform: multiple distinct organic timings
    expect(deltas.size).toBeGreaterThanOrEqual(4);
  });
});
