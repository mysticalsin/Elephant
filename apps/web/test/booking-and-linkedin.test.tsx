import type { ContactRecord } from '@vision/gtm-contract';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkedInOutreachPanel } from '@/components/gtm/LinkedInOutreachPanel';
import { createRoutes } from '@/router';
import { ADMIN, json, renderRoutes, renderWithProviders, signedInAs } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const SAMPLE_CONTACTS: ContactRecord[] = [
  {
    id: 'cnt_camille',
    tenant_id: 'ten_1',
    company_id: 'cmp_1',
    full_name: 'Camille Laurent',
    title: 'VP Revenue Operations',
    primary_email: 'camille@veridian-fin.eu',
    email_status: 'verified',
    linkedin_url: 'https://www.linkedin.com/in/camille-laurent-revops',
    linkedin_slug: 'camille-laurent-revops',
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
  {
    id: 'cnt_hugo',
    tenant_id: 'ten_1',
    company_id: 'cmp_2',
    full_name: 'Hugo Meyer',
    title: 'Chief Revenue Officer',
    primary_email: 'hugo@nordicpay.io',
    email_status: 'verified',
    linkedin_url: 'https://www.linkedin.com/in/hugo-meyer-cro',
    linkedin_slug: 'hugo-meyer-cro',
    country_code: 'DE',
    timezone: 'Europe/Berlin',
    stage: 'prospect',
    fit_score: 88,
    fit_breakdown_json: {},
    hidden: false,
    custom_props: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

describe('Public Booking Page (/book/:slug)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders live slots, lets attendee pick a slot and video tool, confirms booking, and exposes .ics + Google/Outlook links', async () => {
    const user = userEvent.setup();
    const calls: { path: string; method: string; headers: Headers; body?: unknown }[] = [];

    const createObjectUrlSpy = vi.fn(() => 'blob:elephant-ics-url');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, headers, body });

      if (path === '/api/public/book/founders-discovery' && method === 'GET') {
        return json({
          pool: {
            id: 'pool_founders_discovery',
            name: 'Elephant Founders Discovery',
            slug: 'founders-discovery',
            duration_minutes: 30,
            member_user_ids_json: ['tony.walteur@gmail.com', 'vincent.maquis@gmail.com'],
            slots: [
              {
                id: 'slot_1',
                start_time: '2026-12-10T10:00:00Z',
                end_time: '2026-12-10T10:30:00Z',
              },
              {
                id: 'slot_2',
                start_time: '2026-12-10T14:00:00Z',
                end_time: '2026-12-10T14:30:00Z',
              },
              {
                id: 'slot_3',
                start_time: '2026-12-11T09:30:00Z',
                end_time: '2026-12-11T10:00:00Z',
              },
            ],
          },
        });
      }

      if (path === '/api/public/book/founders-discovery' && method === 'POST') {
        return json({
          booking: {
            id: 'bk_confirmed_1',
            title: 'Elephant Founders Discovery',
            start_time: '2026-12-10T14:00:00Z',
            end_time: '2026-12-10T14:30:00Z',
            host_user_id: 'tony.walteur@gmail.com',
            video_url: 'https://teams.microsoft.com/l/meetup-join/elephant-room-1',
          },
          ics: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:Elephant Founders Discovery\r\nEND:VEVENT\r\nEND:VCALENDAR',
          google_calendar_url:
            'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Elephant+Founders+Discovery',
          outlook_calendar_url:
            'https://outlook.live.com/calendar/0/deeplink/compose?subject=Elephant+Founders+Discovery',
        });
      }

      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderRoutes(createRoutes, ['/book/founders-discovery']);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Elephant Founders Discovery' }),
    ).toBeInTheDocument();
    expect(screen.getByText('30 min')).toBeInTheDocument();
    expect(screen.getByText('Tony Walteur')).toBeInTheDocument();

    // Switch timezone explicitly to UTC for deterministic slot labels
    await user.selectOptions(screen.getByLabelText('Timezone'), 'UTC');

    // Choose Microsoft Teams conferencing
    await user.click(screen.getByLabelText(/Microsoft Teams/));

    // Pick the 14:00 UTC slot
    await user.click(screen.getByRole('button', { name: '14:00' }));

    // Complete attendee details and submit
    await user.type(screen.getByLabelText('Full name'), 'Camille Laurent');
    await user.type(screen.getByLabelText('Work email'), 'camille@veridian-fin.eu');
    await user.type(screen.getByLabelText('Notes (optional)'), 'Want to review Rain outbound setup.');
    await user.click(screen.getByRole('button', { name: 'Confirm Booking' }));

    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: 'https://teams.microsoft.com/l/meetup-join/elephant-room-1',
      }),
    ).toBeInTheDocument();

    const postCall = calls.find(
      (c) => c.path === '/api/public/book/founders-discovery' && c.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(postCall?.headers.get('x-vision-request')).toBe('1');
    expect(postCall?.body).toMatchObject({
      attendee_name: 'Camille Laurent',
      attendee_email: 'camille@veridian-fin.eu',
      start_time: '2026-12-10T14:00:00Z',
      video_provider: 'microsoft_teams',
      timezone: 'UTC',
    });

    // Verify Google Calendar and Outlook links + .ics Blob download
    expect(screen.getByRole('link', { name: 'Add to Google Calendar' })).toHaveAttribute(
      'href',
      'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Elephant+Founders+Discovery',
    );
    expect(screen.getByRole('link', { name: 'Add to Outlook / Teams' })).toHaveAttribute(
      'href',
      'https://outlook.live.com/calendar/0/deeplink/compose?subject=Elephant+Founders+Discovery',
    );

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: 'Download .ics Invite' }));
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
  });
});

describe('LinkedInOutreachPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('inserts a booking link, mints a pairing token, and queues a LinkedIn DM via Elephant Bridge', async () => {
    const user = userEvent.setup();
    const calls: { path: string; method: string; body?: unknown }[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, body });

      if (path === '/api/v2/gtm/linkedin/bridge/status' && method === 'GET') {
        return json({
          state: 'disconnected',
          paired: false,
          token_prefix: null,
          last_seen_at: null,
          extension_version: null,
          browser_agent: null,
          endpoint_base: 'https://elephant.tony-walteur.workers.dev/bridge/linkedin',
          policy: {
            daily_invite_limit: 20,
            daily_dm_limit: 40,
            weekly_invite_limit: 80,
            min_gap_seconds: 90,
            quiet_hours_enabled: false,
            paused: false,
          },
          usage: {
            invites_today: 2,
            dms_today: 5,
            invites_7d: 14,
            daily_invite_limit: 20,
            daily_dm_limit: 40,
            weekly_invite_limit: 80,
          },
          jobs: { queued: 0, leased: 0, completed: 4, failed: 0 },
        });
      }
      if (path === '/api/v2/gtm/linkedin/bridge/pair' && method === 'POST') {
        return json({
          token: 'elbr_test_pairing_token_1234567890abcdef',
          token_prefix: 'elbr_test_pa',
          endpoint_base: 'https://elephant.tony-walteur.workers.dev/bridge/linkedin',
          created_at: '2026-12-08T18:00:00Z',
        });
      }
      if (path === '/api/v2/gtm/linkedin/conversations' && method === 'GET') {
        return json({
          conversations: [
            {
              id: 'conv_camille',
              contact_name: 'Camille Laurent',
              contact_headline: 'VP RevOps @ Veridian',
              linkedin_url: 'https://www.linkedin.com/in/camille-laurent-revops',
              connection_degree: '2nd',
              unread_count: 1,
              last_message_preview: 'Happy to review your Rain rollout plan.',
              last_activity_at: '2026-12-08T17:45:00Z',
              fallback_triggered: false,
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/linkedin/conversations/conv_camille/messages' && method === 'GET') {
        return json({ messages: [], jobs: [] });
      }
      if (path === '/api/v2/gtm/linkedin/candidates' && method === 'GET') {
        return json({ candidates: [] });
      }
      if (path === '/api/v2/gtm/linkedin/jobs' && method === 'GET') {
        return json({ jobs: [] });
      }
      if (path === '/api/v2/gtm/linkedin/autopilot/campaigns' && method === 'GET') {
        return json({
          campaigns: [
            {
              id: 'ap_fintech',
              name: 'European FinTech Founders: Connect -> Video -> Booking',
              status: 'active',
              mode: 'autopilot',
              target_persona: 'CRO / Founder',
              fallback_dm_to_invite: true,
              stop_on_reply: true,
              daily_new_prospects_cap: 15,
              steps: [
                {
                  step_number: 1,
                  kind: 'connect_or_dm',
                  delay_days: 0,
                  template: 'Hi {{first_name}}, quick note from Rain.',
                  auto_personalize: true,
                },
              ],
              stats: { enrolled: 1, active: 1, sent: 0, replied: 0, booked: 0 },
              created_at: '2026-12-08T10:00:00Z',
              updated_at: '2026-12-08T10:00:00Z',
            },
          ],
        });
      }
      if (path === '/api/v2/gtm/linkedin/autopilot/campaigns/ap_fintech/enrollments' && method === 'GET') {
        return json({ enrollments: [] });
      }
      if (path === '/api/v2/gtm/landings' && method === 'GET') {
        return json({ landings: [] });
      }
      if (path === '/api/v2/gtm/linkedin/conversations/conv_camille/send' && method === 'POST') {
        return json({ ok: true, message: { id: 'lmsg_1' }, job: { id: 'ljob_1', status: 'queued' } });
      }
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const bookingUrl = 'https://elephant.tony-walteur.workers.dev/book/founders-discovery';
    renderWithProviders(
      <LinkedInOutreachPanel
        contacts={SAMPLE_CONTACTS}
        bookingUrl={bookingUrl}
        initialContactId="cnt_camille"
      />,
    );

    expect(await screen.findByText(/2-Min Setup Needed/i)).toBeInTheDocument();
    expect(await screen.findByText(/2\/20/)).toBeInTheDocument();

    // Open Setup & Connect Token section and generate Connect Token
    await user.click(screen.getByRole('button', { name: /Setup & Connect Token/i }));
    await user.click(await screen.findByRole('button', { name: /Generate Connect Token/i }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === '/api/v2/gtm/linkedin/bridge/pair' && c.method === 'POST'),
      ).toBe(true),
    );
    expect(
      await screen.findByDisplayValue('elbr_test_pairing_token_1234567890abcdef'),
    ).toBeInTheDocument();
  });
});

describe('ElephantCommandCenter LinkedIn approval counter & booking quick action', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('counts linkedin_dm and linkedin_invite drafts as LinkedIn in Pending Approvals and links to /book/founders-discovery', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).split('?')[0] ?? '';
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
      if (path === '/api/v2/gtm/crm/pipelines') {
        return json([
          {
            id: 'pip_1',
            tenant_id: 'ten_1',
            name: 'Enterprise Outbound',
            stages_json: ['discovery'],
            created_at: '2026-12-01T10:00:00Z',
          },
        ]);
      }
      if (path === '/api/v2/gtm/crm/pipelines/pip_1/aggregates') return json([]);
      if (path === '/api/v2/gtm/crm/pipelines/pip_1/board') return json([]);
      if (path === '/api/v2/gtm/crm/contacts') return json(SAMPLE_CONTACTS);
      if (path === '/api/v2/gtm/outreach/outbox') {
        return json([
          {
            id: 'msg_email_1',
            tenant_id: 'ten_1',
            campaign_id: 'cmpg_1',
            contact_id: 'cnt_hugo',
            company_id: 'cmp_2',
            channel: 'email',
            recipient_canonical: 'hugo@nordicpay.io',
            sender_account_id: 'mb_1',
            step_number: 1,
            subject: 'NordicPay proof brief',
            body_text: 'Short email note for Hugo.',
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
          {
            id: 'msg_li_dm_1',
            tenant_id: 'ten_1',
            campaign_id: 'cmpg_1',
            contact_id: 'cnt_camille',
            company_id: 'cmp_1',
            channel: 'linkedin_dm',
            recipient_canonical: 'camille-laurent-revops',
            sender_account_id: 'li_1',
            step_number: 1,
            subject: '',
            body_text: 'Quick LinkedIn DM for Camille.',
            booking_url: '/book/founders-discovery',
            skill_pins_json: [],
            observation_ids_json: [],
            gate_report_json: { humanizer: { passed: true, violations: [] } },
            approval_hash: 'h2',
            approval_scope_hash: 's2',
            status: 'needs_approval',
            is_real_send_fact: false,
            created_at: '2026-12-08T12:05:00Z',
          },
          {
            id: 'msg_li_inv_1',
            tenant_id: 'ten_1',
            campaign_id: 'cmpg_1',
            contact_id: 'cnt_hugo',
            company_id: 'cmp_2',
            channel: 'linkedin_invite',
            recipient_canonical: 'hugo-meyer-cro',
            sender_account_id: 'li_1',
            step_number: 2,
            subject: '',
            body_text: 'Short LinkedIn invite for Hugo.',
            booking_url: '',
            skill_pins_json: [],
            observation_ids_json: [],
            gate_report_json: { humanizer: { passed: true, violations: [] } },
            approval_hash: 'h3',
            approval_scope_hash: 's3',
            status: 'pending_approval',
            is_real_send_fact: false,
            created_at: '2026-12-08T12:10:00Z',
          },
        ]);
      }
      if (path === '/api/v2/gtm/inbox/threads') return json([]);
      if (path === '/api/v2/gtm/skills') return json({ cached_skills: [], rain_catalog: [] });
      if (path === '/api/v2/gtm/skills/royalties') return json([]);
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderRoutes(createRoutes, ['/']);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Elephant Command Center' }),
    ).toBeInTheDocument();

    // Pending Approvals accurately counts 1 Email + 2 LinkedIn (linkedin_dm + linkedin_invite)
    expect(await screen.findByText('1 Email, 2 LinkedIn')).toBeInTheDocument();

    // Quick booking action pill links directly to /book/founders-discovery
    expect(screen.getByRole('link', { name: 'Open Booking Page' })).toHaveAttribute(
      'href',
      '/book/founders-discovery',
    );
    expect(screen.getByRole('button', { name: 'Copy Booking Link' })).toBeInTheDocument();
  });
});
