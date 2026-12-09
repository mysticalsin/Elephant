import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoutes } from '@/router';
import { ADMIN, json, renderRoutes, signedInAs, stubApi } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const PIPELINE = {
  id: 'pip_main',
  tenant_id: 'ten_1',
  name: 'Enterprise Outbound',
  stages_json: ['discovery', 'qualified', 'proposal'],
  created_at: '2026-12-01T10:00:00Z',
};

const AGGREGATES = [
  {
    pipeline_id: 'pip_main',
    tenant_id: 'ten_1',
    stage: 'qualified',
    currency: 'USD',
    deal_count: 2,
    total_amount_minor: 16_000_000,
  },
  {
    pipeline_id: 'pip_main',
    tenant_id: 'ten_1',
    stage: 'proposal',
    currency: 'USD',
    deal_count: 1,
    total_amount_minor: 8_000_000,
  },
];

const COMPANIES = [
  {
    id: 'cmp_1',
    tenant_id: 'ten_1',
    name: 'Payflow Europe',
    custom_name: null,
    primary_domain: 'payflow.eu',
    industry: 'FinTech',
    employee_band: '201-500',
    country_code: 'FR',
    fit_score: 91,
    email_sync_enabled: true,
    hidden: false,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const CONTACTS = [
  {
    id: 'cnt_1',
    tenant_id: 'ten_1',
    company_id: 'cmp_1',
    full_name: 'Claire Moreau',
    title: 'Chief Revenue Officer',
    primary_email: 'claire@payflow.eu',
    email_status: 'verified',
    linkedin_url: 'https://linkedin.com/in/claire-moreau',
    linkedin_slug: 'claire-moreau',
    country_code: 'FR',
    timezone: 'Europe/Paris',
    stage: 'prospect',
    fit_score: 94,
    fit_breakdown_json: {},
    hidden: false,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const OUTBOX_DRAFTS = [
  {
    id: 'msg_1',
    tenant_id: 'ten_1',
    campaign_id: 'cmpg_1',
    contact_id: 'cnt_1',
    company_id: 'cmp_1',
    channel: 'email',
    recipient_canonical: 'claire@payflow.eu',
    sender_account_id: 'mb_1',
    step_number: 1,
    subject: 'Enterprise proof room for Payflow Europe',
    body_text: 'Saw Payflow scaling DACH outbound. Sharing a concise security-verified briefing.',
    booking_url: 'https://cal.elephant.example/tony/intro',
    skill_pins_json: ['rain.fintech-cro@1.2.0'],
    observation_ids_json: ['obs_1'],
    gate_report_json: { humanizer: { passed: true, violations: [] } },
    approval_hash: 'sha256_draft_1',
    approval_scope_hash: 'scope_1',
    status: 'needs_approval',
    is_real_send_fact: false,
    created_at: '2026-12-08T12:00:00Z',
  },
  {
    id: 'msg_2',
    tenant_id: 'ten_1',
    campaign_id: 'cmpg_1',
    contact_id: 'cnt_1',
    company_id: 'cmp_1',
    channel: 'linkedin',
    recipient_canonical: 'claire-moreau',
    sender_account_id: 'li_1',
    step_number: 2,
    subject: '',
    body_text: 'Quick note on Payflow expansion across Europe and shortening security reviews.',
    booking_url: '',
    skill_pins_json: ['rain.linkedin-exec@1.0.0'],
    observation_ids_json: ['obs_1'],
    gate_report_json: { humanizer: { passed: true, violations: [] } },
    approval_hash: 'sha256_draft_2',
    approval_scope_hash: 'scope_2',
    status: 'pending_approval',
    is_real_send_fact: false,
    created_at: '2026-12-08T12:05:00Z',
  },
];

const INBOX_THREADS = [
  {
    id: 'thr_1',
    tenant_id: 'ten_1',
    campaign_id: 'cmpg_1',
    contact_id: 'cnt_1',
    company_id: 'cmp_1',
    channel: 'email',
    subject: 'Re: Enterprise proof room for Payflow Europe',
    status: 'open',
    latest_intent: 'interested',
    prompt_injection_flagged: false,
    suggested_reply: 'Happy to send two slots on Thursday afternoon Paris time.',
    suggested_skills_json: ['rain.fintech-cro'],
    last_message_at: '2026-12-08T14:00:00Z',
  },
];

const SKILLS_CATALOG = {
  cached_skills: [
    {
      id: 'sk_1',
      tenant_id: 'ten_1',
      skill_id: 'rain.fintech-cro',
      version: '1.2.0',
      kind: 'prompt',
      category: 'outbound',
      author_name: 'Rain Collective',
      royalty_bps: 350,
      sha256: 'abc123',
      ed25519_signature: 'sig',
      source: 'rain',
      markdown_body: '# FinTech CRO skill',
      permissions_json: {},
      routing_json: {},
      entitled: true,
      kill_switch_revoked: false,
      cached_at: '2026-12-08T10:00:00Z',
    },
    {
      id: 'sk_2',
      tenant_id: 'ten_1',
      skill_id: 'rain.revops-booking',
      version: '2.0.0',
      kind: 'prompt',
      category: 'booking',
      author_name: 'Rain Collective',
      royalty_bps: 250,
      sha256: 'def456',
      ed25519_signature: 'sig',
      source: 'rain',
      markdown_body: '# RevOps booking',
      permissions_json: {},
      routing_json: {},
      entitled: true,
      kill_switch_revoked: false,
      cached_at: '2026-12-08T10:00:00Z',
    },
  ],
  rain_catalog: [],
};

const ROYALTIES = [
  {
    skill_id: 'rain.fintech-cro',
    skill_version: '1.2.0',
    real_send_events: 14,
    simulated_events: 6,
    real_royalty_microcents: 840_000_000,
    simulated_royalty_microcents: 400_000_000,
  },
];

function stubEmbeddedElephant() {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(input);
    const path = raw.split('?')[0] ?? '';
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ path, method, body: parsedBody });

    const base = signedInAs(ADMIN);
    if (path === '/api/me') return base['/api/me']();
    if (path === '/api/notifications') return base['/api/notifications']();
    if (path === '/api/public/meta') {
      return json({
        privacyContactEmail: 'privacy@elephant.example',
        authProvider: 'passcode',
        gtmRuntime: 'embedded',
      });
    }
    if (path === '/api/v2/gtm/crm/pipelines') return json([PIPELINE]);
    if (path === '/api/v2/gtm/crm/pipelines/pip_main/aggregates') return json(AGGREGATES);
    if (path === '/api/v2/gtm/crm/pipelines/pip_main/board') return json([]);
    if (path === '/api/v2/gtm/crm/companies') return json(COMPANIES);
    if (path === '/api/v2/gtm/crm/contacts') return json(CONTACTS);
    if (path === '/api/v2/gtm/outreach/outbox') return json(OUTBOX_DRAFTS);
    if (path === '/api/v2/gtm/inbox/threads') return json(INBOX_THREADS);
    if (path === '/api/v2/gtm/skills') return json(SKILLS_CATALOG);
    if (path === '/api/v2/gtm/skills/royalties') return json(ROYALTIES);
    if (path === '/api/v2/gtm/outreach/outbox/msg_1/approve' && method === 'POST') {
      return json({ ...OUTBOX_DRAFTS[0], status: 'approved' });
    }
    if (path === '/api/v2/gtm/agent/brief' && method === 'POST') {
      return json({
        booking_url: 'https://cal.elephant.example/tony/intro',
        campaign_id: 'cmpg_new',
        contact_scores: [
          {
            contact_id: 'cnt_1',
            final_fit_score: 94,
            tri_state_score: 92,
            wasm_boosted_score: 94,
            wasm_skill_pin: 'rain.fintech-cro@1.2.0',
            breakdown: { total_score: 94, dimensions: [] },
          },
        ],
        drafts: [OUTBOX_DRAFTS[0]],
        recalled_memories: [],
        routed_skills: [
          {
            skill_id: 'rain.fintech-cro',
            version: '1.2.0',
            kind: 'prompt',
            category: 'outbound',
            sha256: 'abc123',
            score: 0.96,
            match_reasons: ['FinTech CRO match'],
          },
        ],
        run: {
          id: 'run_selix_1',
          tenant_id: 'ten_1',
          brief_text: 'FinTech CRO outbound',
          campaign_id: 'cmpg_new',
          state: 'completed',
          surface: 'command_center',
          created_by: ADMIN.id,
          plan_steps_json: [],
          verifier_report_json: {},
          created_at: '2026-12-08T15:00:00Z',
          updated_at: '2026-12-08T15:00:00Z',
        },
        security_verdict: { blocked: false, highest_severity: null, findings: [] },
        trace_events: [],
      });
    }
    if (path === '/api/v2/gtm/workspace/clear-sample' && method === 'POST') {
      return json({ ok: true });
    }
    if (path === '/api/v2/gtm/workspace/reset' && method === 'POST') {
      return json({ ok: true });
    }
    return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

describe('Elephant Command Center & Global Shell', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders Elephant Command Center on / with live pipeline, approvals, inbox, Rain skills, brief execution, and Command Palette when gtmRuntime is embedded', async () => {
    const user = userEvent.setup();
    const { calls } = stubEmbeddedElephant();

    renderRoutes(createRoutes, ['/']);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Elephant Command Center' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No videos yet' })).not.toBeInTheDocument();

    // Live metrics from embedded GTM runtime
    expect(await screen.findByText('$240,000')).toBeInTheDocument();
    expect(screen.getByText('3 open deals')).toBeInTheDocument();
    expect(screen.getByText(/\$12\.40 est\. royalties/)).toBeInTheDocument();

    // Approval queue, live replies, and active Rain reservoir
    const queueSection = screen.getByRole('region', { name: 'Approval Queue' });
    expect(within(queueSection).getAllByText('Claire Moreau')).toHaveLength(2);
    expect(within(queueSection).getByText('Enterprise proof room for Payflow Europe')).toBeInTheDocument();
    expect(within(queueSection).getByText('Booking link attached')).toBeInTheDocument();

    const repliesSection = screen.getByRole('region', { name: 'Live Replies' });
    expect(
      within(repliesSection).getByText('Re: Enterprise proof room for Payflow Europe'),
    ).toBeInTheDocument();

    const rainSection = screen.getByRole('region', { name: 'Active Rain Playbooks' });
    expect(within(rainSection).getByText('rain.fintech-cro')).toBeInTheDocument();

    // Sidebar uses pure native Elephant sections (Workspace, Growth & Sales, Closing & Media, collapsed Workspace Settings) with zero third-party names
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getByRole('link', { name: 'Messages' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'E-Signature' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Landing Pages' })).toBeInTheDocument();
    expect(within(nav).queryByText(/Bids & Proof|Connections & Aria|DocuSign|Selix/i)).not.toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /Workspace Settings/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(within(nav).queryByRole('link', { name: 'Upload' })).not.toBeInTheDocument();

    // Topbar keeps Vision search box and Elephant Split / Command triggers without Local AI clutter
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('searchbox', { name: 'Search videos and topics' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: /Split/i })).toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: /Local AI/i })).not.toBeInTheDocument();

    // Submit an Elephant AI brief from preset chip
    await user.click(screen.getByRole('button', { name: 'Launch LinkedIn outreach to FinTech CROs' }));
    await user.click(screen.getByRole('button', { name: 'FR' }));
    await user.click(screen.getByRole('button', { name: 'Run with Elephant AI' }));

    expect(await screen.findByText('Run run_selix_1')).toBeInTheDocument();
    expect(screen.getByText('1 contacts scored')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review Drafts →' })).toHaveAttribute(
      'href',
      '/gtm/outbound',
    );

    const briefCall = calls.find(
      (c) => c.path === '/api/v2/gtm/agent/brief' && c.method === 'POST',
    );
    expect(briefCall).toBeDefined();
    expect((briefCall?.body as { icp?: { language?: string } })?.icp?.language).toBe('fr');

    // 1-click Approve draft
    const approveButtons = within(queueSection).getAllByRole('button', { name: 'Approve' });
    await user.click(approveButtons[0]!);
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.path === '/api/v2/gtm/outreach/outbox/msg_1/approve' && c.method === 'POST',
        ),
      ).toBe(true),
    );

    // Open Command Palette via button and verify live records
    await user.click(screen.getByRole('button', { name: /Command/ }));
    const paletteInput = await screen.findByRole('combobox', { name: 'Command palette search' });
    expect(await screen.findByText('Payflow Europe')).toBeInTheDocument();
    expect(screen.getByText('Chief Revenue Officer at Payflow Europe')).toBeInTheDocument();
    expect(screen.getByText('Ask Elephant AI')).toBeInTheDocument();

    // Filter inside Command Palette and close via Escape
    await user.type(paletteInput, 'Payflow');
    expect(screen.getByText('Payflow Europe')).toBeInTheDocument();
    expect(screen.queryByText('Rain Playbooks')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Command palette search' }),
      ).not.toBeInTheDocument(),
    );

    // Open Command Palette via Ctrl+K shortcut
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(
      await screen.findByRole('combobox', { name: 'Command palette search' }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Footer workspace controls
    await user.click(screen.getByRole('button', { name: 'Clear sample data' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === '/api/v2/gtm/workspace/clear-sample' && c.method === 'POST'),
      ).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Reload starter workspace' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === '/api/v2/gtm/workspace/reset' && c.method === 'POST'),
      ).toBe(true),
    );

    expect(calls.some((c) => c.path.includes('localhost:1234'))).toBe(false);
  }, 15_000);

  it('keeps exact Vision empty library state on / when /api/public/meta omits gtmRuntime', async () => {
    stubApi({
      ...signedInAs(ADMIN),
      '/api/public/meta': () => json({ privacyContactEmail: 'privacy@mantu.com' }),
      '/api/library': () => json({ items: [], nextCursor: null }),
      '/api/taxonomy': () =>
        json({ serviceLines: [], offers: [], useCases: [], languages: [], owners: [] }),
      '/api/admin/review-queue': () => json({ items: [] }),
      '/api/admin/videos': () => json({ items: [], nextCursor: null }),
    });

    renderRoutes(createRoutes, ['/']);

    expect(await screen.findByRole('heading', { name: 'No videos yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload a video' })).toHaveAttribute(
      'href',
      '/admin/upload',
    );
    expect(
      screen.queryByRole('heading', { name: 'Elephant Command Center' }),
    ).not.toBeInTheDocument();
    // Secondary sections remain expanded in Vision mode
    expect(screen.getByRole('link', { name: 'Upload' })).toBeInTheDocument();
  });

  it('renders ONE single unified collapsible sidebar (w-64 <-> w-16) with zero duplicate icon rail, auto-collapsing in Split View and hiding in Focus Mode', async () => {
    const user = userEvent.setup();
    stubEmbeddedElephant();

    const { container } = renderRoutes(createRoutes, ['/']);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Elephant Command Center' }),
    ).toBeInTheDocument();

    // Wait for live badge counts (2 pending approvals on LinkedIn & Outreach, 1 open thread on Inbox)
    expect(await screen.findByText('$240,000')).toBeInTheDocument();

    // Only ONE desktop sidebar <aside> exists (no duplicate icon rail or second nav)
    const asides = screen.getAllByRole('complementary');
    expect(asides).toHaveLength(1);
    const sidebar = screen.getByRole('complementary', { name: 'Workspace navigation' });
    expect(screen.queryByRole('complementary', { name: 'Workspace icon rail' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Quick switcher' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Primary' })).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Elephant home' })).toHaveLength(1);
    expect(within(sidebar).getAllByRole('link', { name: 'Messages' })).toHaveLength(1);

    // Expanded state: w-64 sidebar + lg:pl-64 stage padding + Quick Create & Search row
    expect(sidebar).toHaveAttribute('data-sidebar-state', 'expanded');
    expect(sidebar.className).toContain('w-64');
    expect(sidebar.className).toContain('left-0');
    const stage = container.querySelector('[data-shell-stage]') as HTMLElement;
    expect(stage).not.toBeNull();
    expect(stage.className).toContain('lg:pl-64');

    // Quick Create inside sidebar opens Create Launcher
    await user.click(within(sidebar).getByRole('button', { name: 'Quick Create' }));
    expect(await screen.findByText('Create in Elephant')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByText('Create in Elephant')).not.toBeInTheDocument());

    // Quick Search inside sidebar opens Command Palette
    await user.click(within(sidebar).getByRole('button', { name: 'Quick search' }));
    expect(
      await screen.findByRole('combobox', { name: 'Command palette search' }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Command palette search' }),
      ).not.toBeInTheDocument(),
    );

    // Collapse via Topbar toggle button -> same single <aside> shrinks to w-16 and stage shifts to lg:pl-16
    const header = screen.getByRole('banner');
    const collapseBtn = within(header).getByRole('button', { name: 'Collapse sidebar' });
    expect(collapseBtn).toHaveAttribute('title', 'Collapse sidebar (Cmd+.)');
    await user.click(collapseBtn);

    expect(sidebar).toHaveAttribute('data-sidebar-state', 'collapsed');
    expect(sidebar.className).toContain('w-16');
    expect(stage.className).toContain('lg:pl-16');
    expect(screen.getAllByRole('complementary')).toHaveLength(1);

    // Compact icon mode keeps Primary nav, 40x40 icons with tooltips, unread dots, Settings gear, and Expand toggle
    const compactNav = within(sidebar).getByRole('navigation', { name: 'Primary' });
    const inboxIconLink = within(compactNav).getByRole('link', { name: 'Inbox' });
    expect(inboxIconLink.className).toContain('size-10');
    expect(inboxIconLink).toHaveAttribute('title', 'Inbox (1)');
    expect(inboxIconLink.querySelector('[data-unread-dot="true"]')).not.toBeNull();
    const outreachIconLink = within(compactNav).getByRole('link', { name: 'LinkedIn & Outreach' });
    expect(outreachIconLink).toHaveAttribute('title', 'LinkedIn & Outreach (2)');
    expect(outreachIconLink.querySelector('[data-unread-dot="true"]')).not.toBeNull();
    expect(within(sidebar).getByRole('link', { name: 'Workspace Settings' })).toBeInTheDocument();

    // Expand back via sidebar footer button
    const topbarExpandBtn = within(header).getByRole('button', { name: 'Expand sidebar' });
    expect(topbarExpandBtn).toHaveAttribute('title', 'Expand sidebar (Cmd+.)');
    await user.click(within(sidebar).getByRole('button', { name: 'Expand sidebar menu' }));

    expect(sidebar).toHaveAttribute('data-sidebar-state', 'expanded');
    expect(sidebar.className).toContain('w-64');
    expect(stage.className).toContain('lg:pl-64');

    // Opening Split View (\) auto-collapses the unified sidebar to w-16 (lg:pl-16) and closing restores w-64 (lg:pl-64)
    await user.click(within(header).getByRole('button', { name: /Toggle split view/i }));
    await waitFor(() => {
      expect(sidebar).toHaveAttribute('data-sidebar-state', 'collapsed');
      expect(stage.className).toContain('lg:pl-16');
    });

    await user.click(within(header).getByRole('button', { name: /Toggle split view/i }));
    await waitFor(() => {
      expect(sidebar).toHaveAttribute('data-sidebar-state', 'expanded');
      expect(stage.className).toContain('lg:pl-64');
    });

    // Focus Mode (Shift+Escape) hides sidebar cleanly and sets lg:pl-0
    fireEvent.keyDown(window, { key: 'Escape', shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Workspace navigation' })).not.toBeInTheDocument();
      expect(stage.className).toContain('lg:pl-0');
    });
    await user.click(screen.getByRole('button', { name: /Exit Focus Mode/i }));
    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: 'Workspace navigation' })).toHaveAttribute(
        'data-sidebar-state',
        'expanded',
      );
      expect(stage.className).toContain('lg:pl-64');
    });
  }, 15_000);
});
