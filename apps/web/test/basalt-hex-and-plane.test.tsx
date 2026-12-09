import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  InboxThreadRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SalesMarketingCockpit } from '@/components/gtm/SalesMarketingCockpit';
import {
  BASALT_PALETTE,
  BasaltHexMatrix,
  BasaltMiniHexStrip,
  BasaltSparkline,
  CountUpNumber,
  HEX_SWATCH_CLIP_PATH,
  computeHexPolygonPoints,
  computeHexRecencyOpacity,
  solveHexGridLayout,
  type BasaltHexCell,
  type BasaltHexTierSpec,
} from '@/components/insights/BasaltHexMatrix';
import { WorkspaceProvider } from '@/components/shell/WorkspaceContext';
import { StudioTooltipProvider } from '@/components/ui/tooltip';
import { json, renderWithProviders } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function makeSeededPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSampleCells(count = 360): BasaltHexCell[] {
  const rng = makeSeededPrng(20261209);
  const cells: BasaltHexCell[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = rng();
    const tier = r < 0.62 ? 0 : r < 0.86 ? 1 : 2;
    cells.push({
      id: `cell-${i}`,
      tier,
      recency: rng() * 24,
      hot: i === 5 || i === 42 || i === 120,
      label: i === 5 ? 'Spendesk EMEA Proposal' : `Signal Node #${i + 1}`,
      category: tier === 0 ? 'Active Pipeline' : tier === 1 ? 'Proof & LinkedIn' : 'Web Radar',
      metric: i === 5 ? '$145,000 · Proposal' : `${Math.round(rng() * 90 + 10)} pts`,
      detail: i === 5 ? 'Waiting on buyer redline review.' : undefined,
      entityKind: i === 5 ? 'deal' : 'signal',
    });
  }
  return cells;
}

const SAMPLE_TIERS: readonly [BasaltHexTierSpec, BasaltHexTierSpec, BasaltHexTierSpec] = [
  { tier: 0, label: 'Active Pipeline', percent: 62.5, color: BASALT_PALETTE.tier0 },
  { tier: 1, label: 'Proof & LinkedIn', percent: 24.0, color: BASALT_PALETTE.tier1 },
  { tier: 2, label: 'Web Radar & Cold', percent: 13.5, color: BASALT_PALETTE.tier2 },
];

const TEST_COMPANIES: CompanyRecord[] = [
  {
    id: 'cmp_spendesk',
    tenant_id: 'ten_1',
    name: 'Spendesk',
    custom_name: null,
    primary_domain: 'spendesk.com',
    industry: 'FinTech',
    employee_band: '501-1000',
    country_code: 'FR',
    fit_score: 94,
    email_sync_enabled: true,
    hidden: false,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const TEST_CONTACTS: ContactRecord[] = [
  {
    id: 'cnt_camille',
    tenant_id: 'ten_1',
    company_id: 'cmp_spendesk',
    full_name: 'Camille Laurent',
    title: 'VP Revenue Operations',
    primary_email: 'camille@spendesk.com',
    email_status: 'verified',
    linkedin_url: 'https://linkedin.com/in/camille-laurent',
    linkedin_slug: 'camille-laurent',
    country_code: 'FR',
    timezone: 'Europe/Paris',
    stage: 'prospect',
    fit_score: 93,
    fit_breakdown_json: {},
    hidden: false,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const TEST_DEALS: DealRecord[] = [
  {
    id: 'deal_spendesk',
    tenant_id: 'ten_1',
    pipeline_id: 'pip_1',
    company_id: 'cmp_spendesk',
    primary_contact_id: 'cnt_camille',
    title: 'Spendesk EMEA RevOps Expansion',
    stage: 'proposal',
    amount_minor: 14500000,
    currency: 'USD',
    owner_user_id: 'tony.walteur@gmail.com',
    lane_position: 'a0',
    revision: 1,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-08T10:00:00Z',
  },
];

const TEST_DRAFTS: OutboxMessageRecord[] = [
  {
    id: 'msg_1',
    tenant_id: 'ten_1',
    campaign_id: 'cmpg_1',
    contact_id: 'cnt_camille',
    company_id: 'cmp_spendesk',
    channel: 'linkedin_dm',
    recipient_canonical: 'camille-laurent',
    sender_account_id: 'li_1',
    step_number: 1,
    subject: 'Spendesk Proof Room',
    body_text: 'Quick note for Camille.',
    booking_url: '/book/founders-discovery',
    skill_pins_json: [],
    observation_ids_json: [],
    gate_report_json: { humanizer: { passed: true, violations: [] } },
    approval_hash: 'h1',
    approval_scope_hash: 's1',
    status: 'needs_approval',
    is_real_send_fact: false,
    created_at: '2026-12-08T12:00:00Z',
  },
];

const TEST_THREADS: InboxThreadRecord[] = [
  {
    id: 'thr_1',
    tenant_id: 'ten_1',
    campaign_id: 'cmpg_1',
    contact_id: 'cnt_camille',
    company_id: 'cmp_spendesk',
    channel: 'email',
    subject: 'Re: Spendesk EMEA Proof Room',
    status: 'open',
    latest_intent: 'interested',
    prompt_injection_flagged: false,
    suggested_reply: 'Happy to share two Thursday slots.',
    suggested_skills_json: [],
    last_message_at: '2026-12-08T13:00:00Z',
  },
];

describe('Basalt hexagonal telemetry math properties', () => {
  it('solveHexGridLayout produces valid columns, rows, and dimensions fitting inside W x H across 100 deterministic viewports', () => {
    const rng = makeSeededPrng(424242);

    for (let trial = 0; trial < 100; trial += 1) {
      const width = Math.round(360 + rng() * 1140);
      const height = Math.round(160 + rng() * 420);
      const count = Math.round(80 + rng() * 560);
      const gap = 2;

      const layout = solveHexGridLayout(count, width, height, gap);

      expect(layout.cols).toBeGreaterThanOrEqual(8);
      expect(layout.cols).toBeLessThanOrEqual(90);
      expect(layout.rows).toBe(Math.ceil(count / layout.cols));
      expect(layout.cols * layout.rows).toBeGreaterThanOrEqual(count);
      expect(layout.w).toBeGreaterThan(3);
      expect(layout.h).toBeCloseTo(layout.w * 1.1547, 1);
      expect(layout.radius).toBeCloseTo(layout.h / 2, 4);

      if (!layout.fallback) {
        expect(layout.usedW).toBeLessThanOrEqual(width + 0.01);
        expect(layout.usedH).toBeLessThanOrEqual(height + 0.01);
        expect(layout.ox).toBeGreaterThanOrEqual(-0.01);
        expect(layout.oy).toBeGreaterThanOrEqual(-0.01);
      }
    }

    // Verify exact Basalt c=40 fallback when viewport is too tiny to satisfy w > 3 and need <= H
    const tiny = solveHexGridLayout(640, 40, 20, 2);
    expect(tiny.fallback).toBe(true);
    expect(tiny.cols).toBe(40);
    expect(tiny.rows).toBe(16);
    expect(tiny.w).toBe(8);
    expect(tiny.h).toBe(9.2);
  });

  it('computeHexPolygonPoints emits 6 valid pointy-top coordinates at exact radius distance from (cx, cy)', () => {
    const rng = makeSeededPrng(991177);

    for (let trial = 0; trial < 60; trial += 1) {
      const cx = Number((20 + rng() * 600).toFixed(2));
      const cy = Number((20 + rng() * 300).toFixed(2));
      const radius = Number((3 + rng() * 24).toFixed(2));

      const raw = computeHexPolygonPoints(cx, cy, radius);
      const pairs = raw.split(' ');
      expect(pairs).toHaveLength(6);

      const coords = pairs.map((pair) => {
        const [xStr, yStr] = pair.split(',');
        const x = Number(xStr);
        const y = Number(yStr);
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        const dist = Math.hypot(x - cx, y - cy);
        expect(Math.abs(dist - radius)).toBeLessThan(0.03);
        return { x, y };
      });

      // Pointy-top verification: vertex 0 is top center, vertex 3 is bottom center
      expect(Math.abs(coords[0]!.x - cx)).toBeLessThan(0.02);
      expect(Math.abs(coords[0]!.y - (cy - radius))).toBeLessThan(0.02);
      expect(Math.abs(coords[3]!.x - cx)).toBeLessThan(0.02);
      expect(Math.abs(coords[3]!.y - (cy + radius))).toBeLessThan(0.02);
    }
  });

  it('computeHexRecencyOpacity is strictly monotonic, f(0) === 0.3, and bounded in [0.30, 1.00] across 100 trials', () => {
    expect(computeHexRecencyOpacity(0)).toBe(0.3);
    expect(computeHexRecencyOpacity(-12)).toBe(0.3);
    expect(computeHexRecencyOpacity(Number.NaN)).toBe(0.3);
    expect(computeHexRecencyOpacity(10_000)).toBeLessThanOrEqual(1);
    expect(computeHexRecencyOpacity(10_000)).toBeGreaterThanOrEqual(0.3);

    let prev = computeHexRecencyOpacity(0);
    for (let step = 1; step <= 100; step += 1) {
      const x = step * 0.4;
      const val = computeHexRecencyOpacity(x);
      expect(val).toBeGreaterThanOrEqual(0.3);
      expect(val).toBeLessThanOrEqual(1);
      expect(val).toBeGreaterThan(prev);
      prev = val;
    }
  });
});

describe('BasaltHexMatrix, BasaltMiniHexStrip, BasaltSparkline, and CountUpNumber components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders hexagonal polygons, 3 hexagonal legend swatches, Eclaircie hot outlines, hover HUD, click callback, and mode tabs', async () => {
    const user = userEvent.setup();
    const cells = buildSampleCells(320);
    const onSelectCell = vi.fn();
    const onModeChange = vi.fn();

    renderWithProviders(
      <BasaltHexMatrix
        title="REVENUE SIGNALS"
        cells={cells}
        totalCount={24576}
        unitLabel="signals"
        tiers={SAMPLE_TIERS}
        modes={[
          { id: 'signals', label: 'Signals' },
          { id: 'skills', label: 'AI & 44 Skills' },
          { id: 'coverage', label: 'Coverage' },
        ]}
        activeMode="signals"
        onModeChange={onModeChange}
        onSelectCell={onSelectCell}
      />,
    );

    expect(screen.getByTestId('basalt-hex-title')).toHaveTextContent('REVENUE SIGNALS');
    expect(screen.getByTestId('basalt-hex-footer')).toHaveTextContent('320 of 24,576 signals');
    expect(screen.getByTestId('basalt-hex-footer')).toHaveTextContent('Bright: recent');
    expect(screen.getByTestId('basalt-hex-footer')).toHaveTextContent('Outline: needs action');

    // 3 hexagonal swatches with exact clipPath
    for (const tierIdx of [0, 1, 2] as const) {
      const swatch = screen.getByTestId(`basalt-hex-swatch-${tierIdx}`);
      expect(swatch).toBeInTheDocument();
      expect(swatch.style.clipPath).toBe(HEX_SWATCH_CLIP_PATH);
    }

    // 320 rendered polygons + Eclaircie outline highlight on hot cells
    const polygons = document.querySelectorAll('polygon[data-hex-idx]');
    expect(polygons.length).toBe(320);

    const hotPolygons = document.querySelectorAll('polygon[data-hot="true"]');
    expect(hotPolygons.length).toBe(3);
    const hotTarget = document.querySelector('polygon[data-hex-idx="5"]') as SVGPolygonElement | null;
    expect(hotTarget).not.toBeNull();
    expect(hotTarget?.getAttribute('stroke')).toBe(BASALT_PALETTE.outlineHot);

    // Delegated hover displays obsidian HUD tooltip
    fireEvent.pointerMove(hotTarget!);
    const hud = await screen.findByTestId('basalt-hex-hud');
    expect(hud).toHaveTextContent('Spendesk EMEA Proposal');
    expect(hud).toHaveTextContent('$145,000 · Proposal');
    expect(hud).toHaveTextContent('Needs action');
    expect(hud).toHaveTextContent('Click to inspect');

    // Clicking cell invokes onSelectCell with exact cell and index
    fireEvent.click(hotTarget!);
    expect(onSelectCell).toHaveBeenCalledTimes(1);
    expect(onSelectCell).toHaveBeenCalledWith(expect.objectContaining({ id: 'cell-5', label: 'Spendesk EMEA Proposal' }), 5);

    // Leaving SVG dismisses tooltip
    const svg = hotTarget!.closest('svg')!;
    fireEvent.pointerLeave(svg);
    expect(screen.queryByTestId('basalt-hex-hud')).not.toBeInTheDocument();

    // Mode switcher calls onModeChange
    await user.click(screen.getByRole('tab', { name: 'AI & 44 Skills' }));
    expect(onModeChange).toHaveBeenCalledWith('skills');
  });

  it('renders BasaltMiniHexStrip with exact 60 hexagons and BasaltSparkline with polyline + hover readout', () => {
    const { container } = renderWithProviders(
      <div>
        <BasaltMiniHexStrip
          segments={[
            { value: 50, color: BASALT_PALETTE.tier0 },
            { value: 30, color: BASALT_PALETTE.tier1 },
            { value: 20, color: BASALT_PALETTE.tier2 },
          ]}
          hotCount={4}
        />
        <BasaltSparkline
          values={[12, 18, 15, null, 24, 31, 42]}
          labels={['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'today']}
          unit="runs"
          color={BASALT_PALETTE.outlineHot}
        />
        <CountUpNumber value={76.3} decimals={1} suffix="%" durationMs={0} />
      </div>,
    );

    const miniHexes = container.querySelectorAll('polygon[data-mini-hex-idx]');
    expect(miniHexes.length).toBe(60);

    // Sparkline renders 2 polylines because of the null break
    const polylines = container.querySelectorAll('polyline');
    expect(polylines.length).toBe(2);
    expect(polylines[0]?.getAttribute('vector-effect')).toBe('non-scaling-stroke');

    // Hovering sparkline displays readout pill
    const sparkWrapper = screen.getByTestId('basalt-sparkline');
    fireEvent.pointerMove(sparkWrapper, { clientX: 90 });
    const readout = screen.getByTestId('basalt-sparkline-readout');
    expect(readout).toBeInTheDocument();
    expect(readout.textContent).toMatch(/runs|idle/);

    fireEvent.pointerLeave(sparkWrapper);
    expect(screen.queryByTestId('basalt-sparkline-readout')).not.toBeInTheDocument();

    // CountUpNumber with durationMs=0 settles immediately
    expect(screen.getByText('76.3%')).toBeInTheDocument();
  });
});

describe('SalesMarketingCockpit Basalt centerpiece & Automations 5th lens', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('synthesizes Basalt hex matrix on 404 fallback, opens War-Room on hex click, and runs Revenue Workflows in Automations lens', async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; method: string; body?: unknown }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, body });

      if (path === '/api/v2/gtm/workflows' && method === 'GET') {
        return json({
          workflows: [
            {
              id: 'wf_stale_proposal',
              name: 'Stale Proposal SLA Guard',
              description: 'Escalates proposals untouched for 5+ days.',
              trigger_label: 'deal.proposal_idle >= 5d',
              action_summary: 'Create SLA task -> Queue check-in draft',
              enabled: true,
              run_count: 14,
              matched_count: 2,
              last_status: 'healthy',
              sla_hot: true,
            },
            {
              id: 'wf_hot_proof',
              name: 'Hot Buyer Proof Room',
              description: 'Alerts reps when buyers revisit proof pages.',
              trigger_label: 'proof_room.views >= 3',
              action_summary: 'Send owner alert -> Attach booking link',
              enabled: true,
              run_count: 21,
              matched_count: 1,
              last_status: 'healthy',
              sla_hot: true,
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/workflows/wf_stale_proposal' && method === 'PATCH') {
        return json({ ok: true, enabled: (body as { enabled?: boolean })?.enabled });
      }
      if (path === '/api/v2/gtm/workflows/wf_stale_proposal/run' && method === 'POST') {
        const dry = Boolean((body as { dry_run?: boolean })?.dry_run);
        return json({
          ok: true,
          matched_count: 2,
          summary: dry ? 'Dry run matched 2 stale proposals' : 'Executed SLA escalation on 2 deals',
        });
      }
      if (path === '/api/v2/gtm/workflows/sweep' && method === 'POST') {
        return json({
          ok: true,
          evaluated: 2,
          triggered: 3,
          summary: 'Swept 2 workflows · 3 SLA guards evaluated',
        });
      }
      // Deliberately 404 /telemetry/hex-matrix and others to prove graceful deterministic synthesis
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <StudioTooltipProvider>
          <WorkspaceProvider>
            <SalesMarketingCockpit
              deals={TEST_DEALS}
              contacts={TEST_CONTACTS}
              companies={TEST_COMPANIES}
              pendingDrafts={TEST_DRAFTS}
              openThreads={TEST_THREADS}
              activeSkillsCount={44}
              pipelineTotalMinor={14500000}
              pipelineCurrency="USD"
              canOutreach={true}
              canShares={true}
              canCrm={true}
              canAgent={true}
              onSeedBrief={vi.fn()}
            />
          </WorkspaceProvider>
        </StudioTooltipProvider>
      </MemoryRouter>,
    );

    // BasaltHexMatrix centerpiece renders dense honeycomb immediately via deterministic synthesis
    expect(await screen.findByTestId('basalt-hex-matrix')).toBeInTheDocument();
    expect(screen.getByTestId('basalt-hex-title')).toHaveTextContent('REVENUE SIGNALS');
    const hexPolys = document.querySelectorAll('polygon[data-hex-idx]');
    expect(hexPolys.length).toBeGreaterThanOrEqual(320);

    // Switch hex matrix mode to AI & 44 Skills
    await user.click(screen.getByRole('tab', { name: 'AI & 44 Skills' }));
    expect(screen.getByTestId('basalt-hex-title')).toHaveTextContent('AI & 44 SKILLS');

    // Click a hex polygon -> opens War-Room PhysicsDrawer
    const firstPoly = document.querySelector('polygon[data-hex-idx="0"]') as SVGPolygonElement | null;
    expect(firstPoly).not.toBeNull();
    fireEvent.click(firstPoly!);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close War-Room Brief' }));

    // Switch to 5th Directional Lens: Automations
    await user.click(screen.getByRole('tab', { name: /Automations/i }));
    expect(await screen.findByTestId('cockpit-automations-lens')).toBeInTheDocument();
    expect(await screen.findByText('Stale Proposal SLA Guard')).toBeInTheDocument();
    expect(screen.getByText('Hot Buyer Proof Room')).toBeInTheDocument();

    // Dry Run workflow
    expect(screen.getByTestId('workflow-row-wf_stale_proposal')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Dry Run' })[0]!);
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.path === '/api/v2/gtm/workflows/wf_stale_proposal/run' &&
            c.method === 'POST' &&
            (c.body as { dry_run?: boolean })?.dry_run === true,
        ),
      ).toBe(true),
    );
    expect(await screen.findByTestId('workflow-note-wf_stale_proposal')).toHaveTextContent(
      'Dry run matched 2 stale proposals',
    );

    // Run Now workflow
    await user.click(screen.getAllByRole('button', { name: 'Run Now' })[0]!);
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.path === '/api/v2/gtm/workflows/wf_stale_proposal/run' &&
            c.method === 'POST' &&
            (c.body as { dry_run?: boolean })?.dry_run === false,
        ),
      ).toBe(true),
    );

    // Toggle workflow switch
    const toggle = screen.getByRole('switch', { name: 'Toggle Stale Proposal SLA Guard' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.path === '/api/v2/gtm/workflows/wf_stale_proposal' &&
            c.method === 'PATCH' &&
            (c.body as { enabled?: boolean })?.enabled === false,
        ),
      ).toBe(true),
    );

    // Sweep All SLAs
    await user.click(screen.getByRole('button', { name: 'Sweep All SLAs' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === '/api/v2/gtm/workflows/sweep' && c.method === 'POST'),
      ).toBe(true),
    );
    expect(await screen.findByTestId('workflow-sweep-summary')).toHaveTextContent(
      'Swept 2 workflows · 3 SLA guards evaluated',
    );
  });

  it('gracefully falls back on 404 for both /telemetry/hex-matrix and /workflows without throwing', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: { code: 'not_found', message: 'Not found' } }, 404)),
    );

    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <StudioTooltipProvider>
          <WorkspaceProvider>
            <SalesMarketingCockpit
              deals={TEST_DEALS}
              contacts={TEST_CONTACTS}
              companies={TEST_COMPANIES}
              pendingDrafts={TEST_DRAFTS}
              openThreads={TEST_THREADS}
              activeSkillsCount={44}
              pipelineTotalMinor={14500000}
              pipelineCurrency="USD"
              canOutreach={true}
              canShares={true}
              canCrm={true}
              canAgent={true}
              onSeedBrief={vi.fn()}
            />
          </WorkspaceProvider>
        </StudioTooltipProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('basalt-hex-matrix')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Automations/i }));
    expect(await screen.findByText('Stale Proposal SLA Guard')).toBeInTheDocument();
    expect(screen.getByText('Interested Reply Speed-to-Lead')).toBeInTheDocument();
  });
});
