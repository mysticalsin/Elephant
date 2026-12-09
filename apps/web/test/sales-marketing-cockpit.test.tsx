import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  InboxThreadRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SalesMarketingCockpit } from '@/components/gtm/SalesMarketingCockpit';
import { WorkspaceProvider } from '@/components/shell/WorkspaceContext';
import { StudioTooltipProvider } from '@/components/ui/tooltip';
import { json, renderWithProviders } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const COMPANIES: CompanyRecord[] = [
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

const CONTACTS: ContactRecord[] = [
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

const DEALS: DealRecord[] = [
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

const PENDING_DRAFTS: OutboxMessageRecord[] = [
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

const OPEN_THREADS: InboxThreadRecord[] = [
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

describe('SalesMarketingCockpit executive bridge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('switches across all 4 directional lenses, opens PhysicsDrawer war-room, seeds brief, and creates a real sales follow-up task', async () => {
    const user = userEvent.setup();
    const onSeedBrief = vi.fn();
    const taskPosts: unknown[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      const method = (init?.method ?? 'GET').toUpperCase();

      if (path === '/api/v2/gtm/events' && method === 'GET') {
        return json({
          events: [
            {
              id: 'evt_vivatech',
              title: 'VivaTech Paris Executive Summit',
              city: 'Paris',
              dates: 'Jun 11-14',
              status: 'active',
              prospect_count: 14,
              booked_meetings: 4,
              meetings_target: 8,
              pipeline_minor: 32000000,
              currency: 'USD',
              proof_room_slug: 'vivatech-vip',
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/landings' && method === 'GET') {
        return json({
          landings: [
            {
              id: 'lnd_spendesk',
              title: 'Spendesk Revenue Proof Room',
              slug: 'spendesk-proof',
              target_company: 'Spendesk',
              target_persona: 'VP RevOps',
              views: 420,
              leads: 18,
              status: 'published',
              has_video: true,
              has_booking: true,
              has_envelope: true,
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/sign/envelopes' && method === 'GET') {
        return json({
          envelopes: [
            {
              id: 'env_spendesk',
              title: 'Spendesk Enterprise Order Form',
              status: 'sent',
              value_eur: 145000,
              recipient_name: 'Camille Laurent',
              company_name: 'Spendesk',
              deal_id: 'deal_spendesk',
              template_kind: 'order_form',
            },
          ],
        });
      }
      if (path === '/api/library' && method === 'GET') {
        return json({
          items: [
            {
              id: 'vid_1',
              title: 'Spendesk 90-Second Executive Proof Reel',
              section: 'customers',
              posterUrl: null,
              durationMs: 90000,
              serviceLine: null,
              offer: null,
              language: 'en',
              customers: [{ id: 'c1', name: 'Spendesk' }],
              ownerName: 'Tony Walteur',
              publishedAt: 1765200000000,
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/macro/tasks' && method === 'POST') {
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        taskPosts.push(body);
        return json({
          task: {
            id: 'tsk_new_1',
            title: (body as { title?: string })?.title ?? 'Follow-up',
            status: 'todo',
            priority: 'high',
          },
        });
      }
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <StudioTooltipProvider>
          <WorkspaceProvider>
            <SalesMarketingCockpit
              deals={DEALS}
              contacts={CONTACTS}
              companies={COMPANIES}
              pendingDrafts={PENDING_DRAFTS}
              openThreads={OPEN_THREADS}
              activeSkillsCount={12}
              pipelineTotalMinor={14500000}
              pipelineCurrency="USD"
              canOutreach={true}
              canShares={true}
              canCrm={true}
              canAgent={true}
              onSeedBrief={onSeedBrief}
            />
          </WorkspaceProvider>
        </StudioTooltipProvider>
      </MemoryRouter>,
    );

    // Initial Revenue Bridge lens + live Physics Initiative Strip
    expect(
      await screen.findByRole('heading', { name: /Sales & Marketing Executive Cockpit/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('VivaTech Paris Executive Summit')).toBeInTheDocument();
    expect(screen.getByTestId('cockpit-initiative-rail')).toBeInTheDocument();

    // Directional switch forward -> Marketing Initiatives -> Sales Velocity -> Closing & E-Sign -> back to Bridge
    await user.click(screen.getByRole('tab', { name: /Marketing/i }));
    expect((await screen.findAllByText('Spendesk Revenue Proof Room')).length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('tab', { name: /Sales Velocity/i }));
    expect((await screen.findAllByText('Spendesk EMEA RevOps Expansion')).length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('tab', { name: /Closing/i }));
    expect((await screen.findAllByText('Spendesk Enterprise Order Form')).length).toBeGreaterThanOrEqual(1);

    // Open PhysicsDrawer War-Room from the interactive Physics Initiative Strip
    const vivaButtons = screen.getAllByText('VivaTech Paris Executive Summit');
    await user.click(vivaButtons[vivaButtons.length - 1]!);

    const drawer = await screen.findByRole('dialog');
    expect(drawer).toBeInTheDocument();

    // Seed AI Campaign Brief from the War-Room drawer
    await user.click(screen.getByRole('button', { name: /Seed AI Campaign Brief/i }));
    expect(onSeedBrief).toHaveBeenCalledTimes(1);

    // Create a real Sales Follow-Up Task directly from the War-Room drawer
    await user.click(screen.getByRole('button', { name: /Create Follow-Up Task/i }));
    await waitFor(() => expect(taskPosts.length).toBe(1));
  });
});
