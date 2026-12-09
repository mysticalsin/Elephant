import { env } from 'cloudflare:test';
import type {
  ActivityRecord,
  AuditChainVerification,
  BookingRecord,
  ContactRecord,
  DealRecord,
} from '@vision/gtm-contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testConfig, testDeps } from './helpers.js';

// Fixed Monday 2026-06-08T08:00:00.000Z so weekday slot math is 100% deterministic
const FIXED_MONDAY_MS = Date.UTC(2026, 5, 8, 8, 0, 0);

const PRIVATE_LOCKDOWN_VARS = {
  ALLOWED_EMAILS: 'tony.walteur@gmail.com,vincent.maquis@gmail.com,yanezsondagur@gmail.com',
  ADMIN_EMAILS: 'tony.walteur@gmail.com,vincent.maquis@gmail.com,yanezsondagur@gmail.com',
  BOOTSTRAP_ADMIN_EMAIL: 'tony.walteur@gmail.com',
  PRIVATE_ONLY: 'true',
};

async function resetTables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta'),
    env.DB.prepare('DELETE FROM rate_limits'),
    env.DB.prepare('DELETE FROM user_roles'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM users'),
  ]);
}

function makePrivateEmbeddedApp() {
  const deps = testDeps({
    clock: { now: () => FIXED_MONDAY_MS },
    config: testConfig(PRIVATE_LOCKDOWN_VARS),
    gtmV2Proxy: { embedded: true },
  });
  const app = testApp(deps);
  return { deps, app };
}

beforeEach(async () => {
  await resetTables();
});

describe('public Elephant booking route (/api/public/book/:slug) and PRIVATE_ONLY invariants', () => {
  it('exposes ONLY public-safe pool data & multi-day weekday UTC slots while keeping /api/public/gtm/* and /api/public/solutions strictly 401', async () => {
    const { app } = makePrivateEmbeddedApp();

    // 1. Public booking endpoint works anonymously under PRIVATE_ONLY=true when embedded GTM is active
    const res = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    expect(res.status).toBe(200);
    const rawText = await res.text();
    // ZERO private CRM emails or PII leaked in public response
    expect(rawText).not.toContain('@');
    expect(rawText).not.toContain('gmail.com');
    expect(rawText).not.toContain('qonto.com');

    const body = JSON.parse(rawText) as {
      slug: string;
      name: string;
      duration_minutes: number;
      timezone: string;
      hosts: Array<{ display_name: string; name: string }>;
      video_providers: string[];
      slots: Array<{ start_at: string; end_at: string }>;
    };
    expect(body.slug).toBe('founders-discovery');
    expect(body.name).toBe('Elephant Founders Discovery');
    expect(body.duration_minutes).toBe(30);
    expect(body.timezone).toBe('UTC');
    expect(body.hosts).toEqual([
      { display_name: 'Tony Walteur', name: 'Tony Walteur' },
      { display_name: 'Vincent Maquis', name: 'Vincent Maquis' },
      { display_name: 'Yanez Sondagur', name: 'Yanez Sondagur' },
    ]);
    expect(body.video_providers).toEqual(['google_meet', 'microsoft_teams', 'zoom']);
    expect(body.slots.length).toBeGreaterThanOrEqual(25);
    const distinctWeekdays = new Set<string>();
    for (const slot of body.slots) {
      const start = new Date(slot.start_at);
      const end = new Date(slot.end_at);
      distinctWeekdays.add(slot.start_at.slice(0, 10));
      expect(start.getUTCDay()).toBeGreaterThanOrEqual(1);
      expect(start.getUTCDay()).toBeLessThanOrEqual(5);
      expect(start.getUTCHours()).toBeGreaterThanOrEqual(9);
      expect(
        end.getUTCHours() < 17 || (end.getUTCHours() === 17 && end.getUTCMinutes() === 0),
      ).toBe(true);
      expect(end.getTime() - start.getTime()).toBe(30 * 60_000);
    }
    expect(distinctWeekdays.size).toBeGreaterThanOrEqual(5);

    // 2. Unknown slug returns 404
    const notFound = await app.request(`${ORIGIN}/api/public/book/unknown-pool-slug`, {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    expect(notFound.status).toBe(404);

    // 3. Other /api/public/* routes MUST still fail closed 401 under PRIVATE_ONLY=true!
    expect((await app.request(`${ORIGIN}/api/public/gtm/personalize?domain=qonto.com`)).status).toBe(401);
    expect((await app.request(`${ORIGIN}/api/public/solutions`)).status).toBe(401);
    expect((await app.request(`${ORIGIN}/api/public/gtm/solutions`)).status).toBe(401);

    // 4. Encoded path traversal on /api/public/book/ fails closed 401
    expect(
      (await app.request(`${ORIGIN}/api/public/book/..%2Fgtm%2Fpersonalize`)).status,
    ).toBe(401);

    // 5. Vision private-only WITHOUT GTM configured keeps /api/public/book/* strictly 401
    const plainPrivateApp = testApp({
      clock: { now: () => FIXED_MONDAY_MS },
      config: testConfig(PRIVATE_LOCKDOWN_VARS),
    });
    expect(
      (await plainPrivateApp.request(`${ORIGIN}/api/public/book/founders-discovery`)).status,
    ).toBe(401);
  });

  it('books slots with round-robin hosts, video links, RFC 5545 .ics, calendar URLs, CRM contact/deal advancement, and audit chain integrity', async () => {
    const { deps, app } = makePrivateEmbeddedApp();
    const admin = await signedIn(deps, 'admin');

    const getSlotsRes = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      headers: { 'CF-Connecting-IP': '198.51.100.20' },
    });
    expect(getSlotsRes.status).toBe(200);
    const poolInfo = (await getSlotsRes.json()) as {
      slots: Array<{ start_at: string; end_at: string }>;
    };
    const firstSlot = poolInfo.slots[0]!;
    const secondSlot = poolInfo.slots[1]!;

    // 1. Existing contact Hannah Brooks (Payhawk deal is in 'talking') books first slot via Google Meet
    const book1Res = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.21',
      },
      body: JSON.stringify({
        attendee_name: 'Hannah Brooks',
        attendee_email: 'hannah.brooks@payhawk.com',
        start_at: firstSlot.start_at,
        timezone: 'Europe/London',
        notes: 'GDPR and Rain skill provenance walkthrough',
        video_provider: 'google_meet',
      }),
    });
    expect(book1Res.status).toBe(201);
    const book1 = (await book1Res.json()) as {
      host_name: string;
      booking: {
        id: string;
        contact_id: string;
        company_id: string;
        deal_id: string;
        status: string;
        video_url: string;
        host_display_name: string;
        start_time: string;
        end_time: string;
      };
      ics: string;
      google_calendar_url: string;
      outlook_calendar_url: string;
    };
    expect(book1.host_name).toBe('Tony Walteur');
    expect(book1.booking.status).toBe('confirmed');
    expect(book1.booking.contact_id).toBe('ct_sample_hannah');
    expect(book1.booking.company_id).toBe('co_sample_payhawk');
    expect(book1.booking.deal_id).toBe('deal_sample_payhawk');
    expect(book1.booking.host_display_name).toBe('Tony Walteur');
    expect(book1.booking.video_url).toMatch(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);

    // Verify RFC 5545 .ics + Google/Outlook calendar links
    expect(book1.ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(book1.ics).toContain('VERSION:2.0\r\n');
    expect(book1.ics).toContain('PRODID:-//Elephant//Rain Booking//EN\r\n');
    expect(book1.ics).not.toMatch(/cal\.diy/i);
    expect(book1.ics).toContain('BEGIN:VEVENT\r\n');
    expect(book1.ics).toContain('STATUS:CONFIRMED\r\n');
    expect(book1.ics).toContain(`LOCATION:${book1.booking.video_url}\r\n`);
    expect(book1.ics).toContain('END:VCALENDAR\r\n');
    expect(book1.google_calendar_url).toContain('https://calendar.google.com/calendar/render?action=TEMPLATE');
    expect(book1.outlook_calendar_url).toContain('https://outlook.live.com/calendar/0/deeplink/compose');

    // Verify slot is now excluded from available slots and double booking fails 409
    const afterSlotsRes = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      headers: { 'CF-Connecting-IP': '198.51.100.21' },
    });
    const afterPool = (await afterSlotsRes.json()) as {
      slots: Array<{ start_at: string; end_at: string }>;
    };
    expect(afterPool.slots.some((s) => s.start_at === firstSlot.start_at)).toBe(false);

    const doubleBookRes = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.22',
      },
      body: JSON.stringify({
        attendee_name: 'Someone Else',
        attendee_email: 'other@example.com',
        start_at: firstSlot.start_at,
      }),
    });
    expect(doubleBookRes.status).toBe(409);

    // 2. Verify Payhawk deal advanced from 'talking' -> 'meeting_booked' in CRM
    const dealsRes = await call(app, 'GET', '/api/v2/gtm/crm/deals?company_id=co_sample_payhawk', {
      cookie: admin.cookie,
    });
    expect(dealsRes.status).toBe(200);
    const deals = (await dealsRes.json()) as DealRecord[];
    const payhawkDeal = deals.find((d) => d.id === 'deal_sample_payhawk');
    expect(payhawkDeal?.stage).toBe('meeting_booked');

    // 3. Brand-new prospect books second slot via Microsoft Teams -> rotates to 2nd host & creates CRM contact
    const book2Res = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.23',
      },
      body: JSON.stringify({
        attendee_name: 'Elena Rossi',
        attendee_email: 'elena.rossi@newco-payments.eu',
        start_at: secondSlot.start_at,
        timezone: 'Europe/Rome',
        video_provider: 'microsoft_teams',
      }),
    });
    expect(book2Res.status).toBe(201);
    const book2 = (await book2Res.json()) as {
      booking: { id: string; contact_id: string; video_url: string; host_display_name: string };
    };
    expect(book2.booking.host_display_name).toBe('Vincent Maquis');
    expect(book2.booking.video_url).toMatch(/^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//);

    // Verify new contact exists in CRM with stage 'meeting_booked'
    const newCtRes = await call(app, 'GET', `/api/v2/gtm/crm/contacts/${book2.booking.contact_id}`, {
      cookie: admin.cookie,
    });
    expect(newCtRes.status).toBe(200);
    const newCt = (await newCtRes.json()) as ContactRecord;
    expect(newCt.primary_email).toBe('elena.rossi@newco-payments.eu');
    expect(newCt.stage).toBe('meeting_booked');

    // Verify durable bookings, CRM activity, and intact SHA-256 audit chain
    const storedBookings = (await (
      await call(app, 'GET', '/api/v2/gtm/scheduling/bookings', { cookie: admin.cookie })
    ).json()) as BookingRecord[];
    expect(storedBookings.some((b) => b.id === book1.booking.id && b.host_user_id === 'tony.walteur@gmail.com')).toBe(true);
    expect(storedBookings.some((b) => b.id === book2.booking.id && b.host_user_id === 'vincent.maquis@gmail.com')).toBe(true);

    const acts = (await (
      await call(app, 'GET', '/api/v2/gtm/crm/activities?contact_id=ct_sample_hannah', {
        cookie: admin.cookie,
      })
    ).json()) as ActivityRecord[];
    expect(acts.some((a) => a.kind === 'meeting_booked' && a.deal_id === 'deal_sample_payhawk')).toBe(true);

    const auditVerify = (await (
      await call(app, 'GET', '/api/v2/gtm/audit/verify', { cookie: admin.cookie })
    ).json()) as AuditChainVerification;
    expect(auditVerify.verified).toBe(true);
  });

  it('enforces viewer rate limit on POST /api/public/book/:slug', async () => {
    const { app } = makePrivateEmbeddedApp();
    let got429 = false;
    // OTP_VERIFY_IP_LIMIT is 50 requests / 15 min per /24 bucket; the 51st triggers 429
    for (let i = 0; i < 55; i += 1) {
      const res = await app.request(`${ORIGIN}/api/public/book/unknown-rate-limit-check`, {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.99',
        },
        body: JSON.stringify({
          attendee_name: 'Rate Limit Check',
          attendee_email: 'rl@example.com',
          start_at: new Date(FIXED_MONDAY_MS + 2 * 60 * 60_000).toISOString(),
        }),
      });
      if (res.status === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  }, 15_000);
});
