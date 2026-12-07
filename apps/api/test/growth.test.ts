import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const deps = testDeps();
const app = testApp(deps);

let admin: { cookie: string; user: { id: string; email: string } };

function req(path: string, init: RequestInit = {}, cookie?: string) {
  const writes = init.method && init.method !== 'GET' && init.method !== 'HEAD';
  return app.request(`${ORIGIN}${path}`, {
    ...init,
    headers: {
      ...(writes ? csrfHeaders : {}),
      ...(writes ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
}

beforeAll(async () => {
  await env.DB.batch(
    [
      'executive_briefs',
      'booking_links',
      'event_checkins',
      'event_booths',
      'customer_advocates',
      'partner_portals',
      'sandbox_previews',
      'outbound_enrollments',
      'outbound_sequences',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 5: Outbound, Viral PLG, Partners & Events (#34-#40)', () => {
  it('runs proof-triggered outbound auto-pause, 60s viral sandbox, partner portal, 1-click advocate approval, QR event booth, smart booking router & executive brief', async () => {
    // #34 Outbound sequence + enrollment + auto-pause
    const seqRes = await req(
      '/api/growth/sequences',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Freight ABM Followup',
          triggerSignal: 'ABM page visit',
          accountName: 'Northwind Freight',
          proofHeadline: '84% faster invoice close',
          proofUrl: 'https://elephant.example/room/nw',
        }),
      },
      admin.cookie,
    );
    expect(seqRes.status).toBe(201);
    const { sequence, compliance } = (await seqRes.json()) as {
      sequence: { id: string };
      compliance: Array<{ compliant: boolean }>;
    };
    expect(compliance.every((x) => x.compliant)).toBe(true);

    const enrRes = await req(
      '/api/growth/sequences/enroll',
      {
        method: 'POST',
        body: JSON.stringify({
          sequenceId: sequence.id,
          prospectEmail: 'vp@northwind.example',
          accountName: 'Northwind Freight',
        }),
      },
      admin.cookie,
    );
    expect(enrRes.status).toBe(201);
    const { enrollment } = (await enrRes.json()) as { enrollment: { id: string } };

    const pauseRes = await req(
      `/api/growth/enrollments/${enrollment.id}/evaluate`,
      { method: 'POST', body: JSON.stringify({ heatScore: 72, roomOpened: true }) },
      admin.cookie,
    );
    expect(pauseRes.status).toBe(200);
    const paused = (await pauseRes.json()) as { enrollment: { status: string } };
    expect(paused.enrollment.status).toBe('paused_engaged');

    // #35 Viral PLG 60s Sandbox Cloner
    const sbRes = await req('/api/public/growth/sandbox', {
      method: 'POST',
      body: JSON.stringify({ companyName: 'Orbit Systems', sourceUrl: 'https://orbit.example' }),
    });
    expect(sbRes.status).toBe(201);
    const { sandbox } = (await sbRes.json()) as { sandbox: { slug: string } };
    const sbGet = await req(`/api/public/growth/sandbox/${sandbox.slug}`);
    expect(sbGet.status).toBe(200);

    // #36 Partner Portal + deal registration
    const partnerRes = await req(
      '/api/growth/partners',
      {
        method: 'POST',
        body: JSON.stringify({
          partnerName: 'Deloitte Digital',
          coBrandedHeadline: 'Joint Cloud Automation Accelerator',
        }),
      },
      admin.cookie,
    );
    expect(partnerRes.status).toBe(201);
    const { portal } = (await partnerRes.json()) as { portal: { slug: string } };
    const regDeal = await req(`/api/public/growth/partners/${portal.slug}/register-deal`, { method: 'POST', body: '{}' });
    expect(regDeal.status).toBe(201);

    // #37 Customer Advocacy & 1-click Quote Approval
    const advRes = await req(
      '/api/growth/advocates',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Jordan Lee',
          email: 'jordan@northwind.example',
          company: 'Northwind Freight',
          industry: 'Logistics',
          quoteText: 'Elephant cut our enterprise security & ROI review cycle in half.',
        }),
      },
      admin.cookie,
    );
    expect(advRes.status).toBe(201);
    const { approvalPath } = (await advRes.json()) as { approvalPath: string };
    const apprRes = await req(approvalPath, { method: 'POST', body: JSON.stringify({ decision: 'approved' }) });
    expect(apprRes.status).toBe(200);

    // #38 Event QR Booth + mobile check-in
    const evRes = await req(
      '/api/growth/events',
      {
        method: 'POST',
        body: JSON.stringify({
          eventName: 'KubeCon Paris',
          boothCode: 'B-42',
          headline: 'Scan for Live Architecture Room',
        }),
      },
      admin.cookie,
    );
    expect(evRes.status).toBe(201);
    const { booth, qrSvg } = (await evRes.json()) as { booth: { slug: string }; qrSvg: string };
    expect(qrSvg).toContain('<svg');
    const checkin = await req(`/api/public/growth/events/${booth.slug}/checkin`, {
      method: 'POST',
      body: JSON.stringify({ email: 'cto@attendee.example', name: 'Pat CTO', company: 'Attendee Co' }),
    });
    expect(checkin.status).toBe(201);

    // #39 Smart Booking Router
    const bkRes = await req(
      '/api/growth/bookings',
      {
        method: 'POST',
        body: JSON.stringify({
          ownerName: 'Alex AE',
          ownerEmail: 'alex@mantu.com',
          provider: 'calcom',
          bookingUrl: 'https://cal.com/alex-ae/30min',
          industry: 'Logistics',
        }),
      },
      admin.cookie,
    );
    expect(bkRes.status).toBe(201);
    const routeRes = await req('/api/public/growth/booking-route?industry=Logistics');
    expect(routeRes.status).toBe(200);

    // #40 "Forward to My Boss" Executive Brief
    const briefRes = await req(
      '/api/growth/briefs',
      {
        method: 'POST',
        body: JSON.stringify({
          accountName: 'Northwind Freight',
          championName: 'Alex Ops',
          bossTitle: 'CFO',
          roiAnnualSavingsUsd: 420_000,
          paybackMonths: 2.2,
        }),
      },
      admin.cookie,
    );
    expect(briefRes.status).toBe(201);
    const { brief } = (await briefRes.json()) as { brief: { token: string } };
    const pubBrief = await req(`/api/public/growth/briefs/${brief.token}`);
    expect(pubBrief.status).toBe(200);
  });
});
