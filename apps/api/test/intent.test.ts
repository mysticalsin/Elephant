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
      'access_renewal_requests',
      'deal_outcomes',
      'gtm_signal_events',
      'gtm_alert_rules',
      'crm_sync_records',
      'crm_connections',
      'deal_room_dwell_events',
      'deal_room_annotations',
      'deal_room_agreements',
      'deal_room_milestones',
      'deal_rooms',
      'dev_outbox',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 3: Buyer Intent, Signal Intelligence & RevOps (#19-#25)', () => {
  it('connects Salesforce CRM, auto-provisions Deal Room on Proposal stage, computes Buying Committee & Deal Heat, dispatches Slack/Email alerts, attributes revenue, builds heatmaps & renews expired links', async () => {
    // #22 Connect Salesforce CRM
    const connRes = await req(
      '/api/intent/crm/connections',
      {
        method: 'POST',
        body: JSON.stringify({
          provider: 'salesforce',
          name: 'Enterprise SFDC',
          instanceUrl: 'https://mantu.my.salesforce.com',
          autoCreateRoomStages: ['Discovery', 'Proposal'],
        }),
      },
      admin.cookie,
    );
    expect(connRes.status).toBe(201);
    const { connection } = (await connRes.json()) as { connection: { id: string } };

    // #22 Sync opportunity -> auto-provisions Digital Deal Room
    const syncRes = await req(
      '/api/intent/crm/sync',
      {
        method: 'POST',
        body: JSON.stringify({
          connectionId: connection.id,
          externalDealId: 'OPP-9001',
          accountName: 'GlobalFreight Corp',
          accountDomain: 'globalfreight.example',
          stage: 'Proposal',
          amountUsd: 320_000,
        }),
      },
      admin.cookie,
    );
    expect(syncRes.status).toBe(200);
    const syncData = (await syncRes.json()) as {
      record: { id: string; dealRoomId: string | null };
      dealRoomUrl: string | null;
      outboundPatch: Record<string, unknown>;
    };
    expect(syncData.record.dealRoomId).toBeTruthy();
    expect(syncData.dealRoomUrl).toContain('/room/');
    expect(syncData.outboundPatch.Elephant_Deal_Heat__c).toBeTypeOf('number');

    const roomId = syncData.record.dealRoomId!;
    const roomToken = syncData.dealRoomUrl!.split('/room/')[1]!;

    // Simulate buyer committee activity in the auto-provisioned room (NDA + dwell + annotation)
    const ndaRes = await req(`/api/public/rooms/${roomToken}/nda/accept`, {
      method: 'POST',
      body: JSON.stringify({ signerEmail: 'cfo@globalfreight.example', signerName: 'Dana CFO' }),
    });
    expect(ndaRes.status).toBe(201);

    const dwellRes = await req(`/api/public/rooms/${roomToken}/dwell`, {
      method: 'POST',
      body: JSON.stringify({
        analyticsConsent: true,
        viewerEmail: 'cfo@globalfreight.example',
        documentId: 'pricing-deck',
        pageNumber: 3,
        dwellMs: 26_000,
      }),
    });
    expect(dwellRes.status).toBe(201);
    await req(`/api/public/rooms/${roomToken}/annotations`, {
      method: 'POST',
      body: JSON.stringify({
        targetKind: 'document',
        targetId: 'pricing-deck',
        anchorLabel: 'Page 3',
        authorEmail: 'security@globalfreight.example',
        authorName: 'Sam CISO',
        body: 'Confirm SOC2 Type II report coverage.',
      }),
    });

    // #21 Create Slack & Access Renewal alert rules + test dispatch
    const ruleRes = await req(
      '/api/intent/alerts/rules',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Slack Hot Deals',
          channel: 'slack',
          destination: 'https://hooks.slack.com/services/T00/B00/XXX',
          triggerKind: 'access_renewal',
          minHeatScore: 50,
        }),
      },
      admin.cookie,
    );
    expect(ruleRes.status).toBe(201);
    const { rule } = (await ruleRes.json()) as { rule: { id: string } };

    const testAlertRes = await req(`/api/intent/alerts/rules/${rule.id}/test`, { method: 'POST' }, admin.cookie);
    expect(testAlertRes.status).toBe(200);
    const testAlert = (await testAlertRes.json()) as { payload: { blocks: unknown[] } };
    expect(Array.isArray(testAlert.payload.blocks)).toBe(true);

    // #23 Log closed-won & closed-lost outcomes for Content-to-Revenue Attribution
    const wonRes = await req(
      '/api/intent/outcomes',
      {
        method: 'POST',
        body: JSON.stringify({
          accountName: 'GlobalFreight Corp',
          accountDomain: 'globalfreight.example',
          status: 'won',
          amountUsd: 320_000,
          cycleDays: 22,
          dealRoomId: roomId,
        }),
      },
      admin.cookie,
    );
    expect(wonRes.status).toBe(201);

    // #25 Public buyer requests access renewal on expired link -> triggers alert rule -> 1-click admin approval extends room
    const reqRenew = await req('/api/public/access-renewals', {
      method: 'POST',
      body: JSON.stringify({
        targetKind: 'deal_room',
        targetId: roomId,
        requesterEmail: 'cfo@globalfreight.example',
        requesterName: 'Dana CFO',
        note: 'Sharing with board this Friday',
      }),
    });
    expect(reqRenew.status).toBe(201);
    const { renewal } = (await reqRenew.json()) as { renewal: { id: string } };

    const approveRes = await req(
      `/api/intent/renewals/${renewal.id}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: 'approved', extendDays: 14 }),
      },
      admin.cookie,
    );
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as { renewal: { status: string; extendedDays: number } };
    expect(approved.renewal.status).toBe('approved');
    expect(approved.renewal.extendedDays).toBe(14);

    // Verify full overview combines Buying Committee (#19/#20), Attribution (#23), Heatmaps (#24), Signals (#21), Renewals (#25)
    const overviewRes = await req('/api/intent/overview', {}, admin.cookie);
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      committees: Array<{ domain: string; members: unknown[]; heat: { score: number } }>;
      attribution: Array<{ assetId: string; wonRevenueUsd: number }>;
      heatmap: Array<{ bucketIndex: number; isHotspot: boolean }>;
      signalEvents: unknown[];
      renewals: unknown[];
    };
    const gf = overview.committees.find((c) => c.domain === 'globalfreight.example');
    expect(gf).toBeDefined();
    expect(gf!.members.length).toBeGreaterThanOrEqual(2);
    expect(gf!.heat.score).toBeGreaterThan(20);
    expect(overview.attribution.some((a) => a.assetId === `room:${roomId}` && a.wonRevenueUsd === 320_000)).toBe(true);
    expect(overview.heatmap.some((b) => b.bucketIndex === 3 && b.isHotspot)).toBe(true);
    expect(overview.signalEvents.length).toBeGreaterThanOrEqual(2);
    expect(overview.renewals.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects public access-renewal requests with an invalid requester email', async () => {
    const res = await req('/api/public/access-renewals', {
      method: 'POST',
      body: JSON.stringify({
        targetKind: 'deal_room',
        targetId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
        requesterEmail: 'not-an-email',
        requesterName: 'Dana',
      }),
    });
    expect(res.status).toBe(400);
  });
});
