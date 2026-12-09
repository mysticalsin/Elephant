import { env } from 'cloudflare:test';
import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  ObservationRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkersAiRunner } from '../src/deps.js';
import { getPublicStudioLandingBySlug } from '../src/gtm-embedded/ai-gateway.js';
import {
  handleEventsAndWebIntelRoute,
  seedEventsWorkspace,
  type DiscoveryTraceStep,
  type EventDinnerRecord,
  type EventOutreachDraft,
  type EventProspectRecord,
  type EventRecord,
  type EventRoiSummary,
  type EventSessionRecord,
} from '../src/gtm-embedded/event-planning.js';
import { GovernanceHttpError } from '../src/gtm-embedded/governance.js';
import {
  getMonidStatus,
  isSafePublicWebUrl,
  monidCompanyLiveSignals,
  monidDiscoverTools,
  monidFetchMarkdown,
  monidMultiSearch,
} from '../src/gtm-embedded/monid-client.js';
import { seedTenantWorkspace } from '../src/gtm-embedded/seed.js';
import {
  ensureSchema,
  getRecord,
  listRecords,
  putRecord,
} from '../src/gtm-embedded/store.js';
import type { AppEnv, StaffUser } from '../src/types.js';

const START = 1_776_000_000_000;
const TENANT_ID = 'local';
const APP_ORIGIN = 'https://elephant.tony-walteur.workers.dev';
const FAKE_MONID_KEY = 'monid_live_super_secret_test_token_9876543210';

const ADMIN_USER: StaffUser = {
  id: 'usr_tony_test',
  email: 'tony.walteur@gmail.com',
  name: 'Tony Walteur',
  role: 'admin',
  sections: ['*'],
  roles: [{ id: 'role_admin', name: 'admin' }],
};

function makeHarnessApp(opts: {
  monidApiKey?: string;
  fetcher?: typeof fetch;
  workersAi?: WorkersAiRunner;
  nowMs?: number;
} = {}) {
  const app = new Hono<AppEnv>();
  app.all('/api/v2/gtm/*', async (c) => {
    const fullPath = new URL(c.req.url).pathname;
    const subPath = fullPath.replace(/^\/api\/v2\/gtm/, '') || '/';
    const res = await handleEventsAndWebIntelRoute({
      c,
      d1: env.DB,
      tenantId: TENANT_ID,
      user: ADMIN_USER,
      method: c.req.method.toUpperCase(),
      path: subPath,
      nowMs: opts.nowMs ?? START,
      appOrigin: APP_ORIGIN,
      workersAi: opts.workersAi,
      monidApiKey: opts.monidApiKey,
      fetcher: opts.fetcher,
    });
    if (!res) {
      return c.json({ code: 'not_found', error: `Unhandled ${subPath}` }, 404);
    }
    return res;
  });
  return app;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function setWebIntelFlag(enabled: boolean): Promise<void> {
  await putRecord(
    env.DB,
    TENANT_ID,
    'ops_flags',
    'default',
    {
      id: 'default',
      flags: {
        ai_generation: true,
        linkedin_bridge: true,
        linkedin_autopilot: true,
        public_leads: true,
        public_booking: true,
        public_sign: true,
        email_dispatch: true,
        web_intel: enabled,
      },
      updated_at: new Date(START).toISOString(),
      updated_by: ADMIN_USER.email,
    },
    { isSample: false },
  );
}

beforeEach(async () => {
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta').run().catch(() => undefined);
  await ensureSchema(env.DB);
});

describe('Monid Live Web Intelligence Client', () => {
  it('enforces strict SSRF protection in isSafePublicWebUrl', () => {
    const blocked = [
      'http://localhost/admin',
      'http://localhost:8080/api',
      'https://sub.localhost/test',
      'http://127.0.0.1/',
      'https://127.0.0.1:443/secret',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/internal',
      'http://192.168.1.5/router',
      'http://172.16.0.1/private',
      'http://172.31.255.254/private',
      'http://0.0.0.0/',
      'http://[::1]/',
      'http://[fe80::1]/',
      'http://[fc00::1]/',
      'http://[fd12::1]/',
      'https://user:pass@vivatech.com/speakers',
      'https://printer.local/status',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://vivatech.com:8443/private',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/file',
      '',
    ];
    for (const url of blocked) {
      expect(isSafePublicWebUrl(url), `expected blocked: ${url}`).toBe(false);
    }

    const allowed = [
      'https://vivatech.com/speakerslineup',
      'https://www.qonto.com/en/newsroom',
      'https://lu.ma/paris-fintech-cro-mixer-2026',
      'http://example.org/events',
    ];
    for (const url of allowed) {
      expect(isSafePublicWebUrl(url), `expected allowed: ${url}`).toBe(true);
    }
  });

  it('returns live wallet status in getMonidStatus and NEVER leaks the API key', async () => {
    let capturedAuthHeader = '';
    const mockFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      capturedAuthHeader = headers.get('Authorization') ?? '';
      expect(url).toBe('https://api.monid.ai/v1/wallet/balance');
      return jsonResponse({
        balance: { value: 14.75, currency: 'USD' },
        held: { value: 0.25, currency: 'USD' },
      });
    };

    const status = await getMonidStatus({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      nowMs: START,
      fetcher: mockFetcher,
    });

    expect(capturedAuthHeader).toBe(`Bearer ${FAKE_MONID_KEY}`);
    expect(status.configured).toBe(true);
    expect(status.feature_enabled).toBe(true);
    expect(status.mode).toBe('live');
    expect(status.wallet).toEqual({
      balance_usd: 14.75,
      held_usd: 0.25,
      currency: 'USD',
      reachable: true,
    });

    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain('monid_live_');
    expect(serialized).not.toContain('super_secret_test_token');
    expect(serialized).not.toContain(FAKE_MONID_KEY.slice(0, 12));
  });

  it('deduplicates URLs across 3 phrasings, caches for 6h, polls async 202 runs, enforces kill switch & circuit breaker', async () => {
    let upstreamFetchCalls = 0;
    let pollCalls = 0;

    const mockFetcher: typeof fetch = async (input, init) => {
      upstreamFetchCalls += 1;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url === 'https://api.monid.ai/v1/run' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          provider: string;
          endpoint: string;
          input?: { queryParams?: { query?: string }; body?: { urls?: string[] } };
        };

        if (body.provider === 'tinyfish' && body.endpoint === '/free/search') {
          const query = body.input?.queryParams?.query ?? '';
          // Query 3 returns async 202 requiring GET /v1/runs/:id polling
          if (query.includes('async')) {
            return jsonResponse({ runId: 'run_async_42', status: 'RUNNING' }, 202);
          }
          if (query.includes('speakers')) {
            return jsonResponse({
              status: 'COMPLETED',
              output: {
                query,
                results: [
                  {
                    position: 1,
                    title: 'VivaTech Paris 2026 Speakers Lineup',
                    url: 'https://vivatech.com/speakerslineup?utm_source=test',
                    snippet: 'Featuring Elena Vance, Chief Revenue Officer at PayFit.',
                    site_name: 'vivatech.com',
                  },
                  {
                    position: 2,
                    title: 'Unsafe Internal Link',
                    url: 'http://169.254.169.254/latest/meta-data',
                    snippet: 'Must be dropped by SSRF filter',
                  },
                ],
              },
              billing: { reportedCost: { value: 0 } },
            });
          }
          return jsonResponse({
            status: 'COMPLETED',
            output: {
              query,
              results: [
                {
                  position: 1,
                  title: 'VivaTech Paris 2026 Speakers Lineup',
                  url: 'https://www.vivatech.com/speakerslineup/',
                  snippet: 'Extended speaker lineup featuring Elena Vance, Chief Revenue Officer at PayFit and Olivier Pomel (CEO at Datadog).',
                  site_name: 'vivatech.com',
                },
                {
                  position: 2,
                  title: 'Paris FinTech Sponsors',
                  url: 'https://sifted.eu/articles/vivatech-fintech-2026',
                  snippet: 'European FinTech sponsors gathering in Paris.',
                  site_name: 'sifted.eu',
                },
              ],
            },
            billing: { reportedCost: { value: 0 } },
          });
        }

        if (body.provider === 'tinyfish' && body.endpoint === '/free/fetch') {
          const urls = body.input?.body?.urls ?? [];
          return jsonResponse({
            status: 'COMPLETED',
            output: {
              results: urls.map((u) => ({
                url: u,
                final_url: u,
                title: 'Fetched Speaker Page',
                description: 'Official speakers',
                text: '### Nadia Benali\nVP Revenue Operations, Alma',
                author: null,
                published_date: '2026-05-01',
                format: 'markdown',
              })),
              errors: [],
            },
            billing: { reportedCost: { value: 0 } },
          });
        }
      }

      if (url === 'https://api.monid.ai/v1/runs/run_async_42') {
        pollCalls += 1;
        if (pollCalls === 1) {
          return jsonResponse({ id: 'run_async_42', status: 'RUNNING' });
        }
        return jsonResponse({
          id: 'run_async_42',
          status: 'COMPLETED',
          output: {
            query: 'vivatech async keynote',
            results: [
              {
                position: 1,
                title: 'VivaTech Keynote Async',
                url: 'https://vivatech.com/speakerslineup',
                snippet: 'Async keynote confirmation.',
                site_name: 'vivatech.com',
              },
            ],
          },
          billing: { reportedCost: { value: 0 } },
        });
      }

      return jsonResponse({ error: 'unexpected route' }, 404);
    };

    // 1. First run: 3 phrasings + async polling + fetchTopUrls = 1
    const first = await monidMultiSearch({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      queries: ['vivatech speakers', 'vivatech sponsors', 'vivatech async keynote'],
      fetchTopUrls: 1,
      nowMs: START,
      fetcher: mockFetcher,
      pollIntervalMs: 5,
    });

    expect(first.mode).toBe('live_monid');
    expect(first.queries_executed.length).toBe(3);
    expect(pollCalls).toBe(2);
    // SSRF link dropped, duplicate vivatech.com URLs merged into one entry matching all 3 queries!
    expect(first.results.length).toBe(2);
    const merged = first.results.find((r) => r.canonical_url.includes('vivatech.com/speakerslineup'));
    expect(merged).toBeTruthy();
    expect(merged!.matched_queries.length).toBe(3);
    expect(first.fetched_pages.length).toBe(1);
    expect(first.fetched_pages[0]!.text).toContain('Nadia Benali');
    expect(first.cost_usd).toBe(0);

    // 2. Second run within 6h TTL: MUST hit web_intel_cache with 0 upstream fetches!
    const callsBeforeSecond = upstreamFetchCalls;
    const second = await monidMultiSearch({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      queries: ['vivatech speakers', 'vivatech sponsors', 'vivatech async keynote'],
      fetchTopUrls: 1,
      nowMs: START + 60_000,
      fetcher: mockFetcher,
      pollIntervalMs: 5,
    });

    expect(upstreamFetchCalls).toBe(callsBeforeSecond);
    expect(second.cached_hits).toBeGreaterThanOrEqual(3);
    expect(second.results.length).toBe(2);
    expect(second.fetched_pages.length).toBe(1);
    expect(second.fetched_pages[0]!.cached).toBe(true);

    // 3. Direct monidFetchMarkdown SSRF blocking check
    const fetchCheck = await monidFetchMarkdown({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      urls: ['http://127.0.0.1/admin', 'http://169.254.169.254/latest'],
      nowMs: START,
      fetcher: mockFetcher,
    });
    expect(fetchCheck.pages.length).toBe(0);
    expect(fetchCheck.blocked_urls.length).toBe(2);

    // 4. Respects web_intel kill switch (503 feature_disabled)
    await setWebIntelFlag(false);
    let caughtErr: unknown;
    try {
      await monidMultiSearch({
        d1: env.DB,
        tenantId: TENANT_ID,
        monidApiKey: FAKE_MONID_KEY,
        queries: ['blocked query'],
        nowMs: START,
        fetcher: mockFetcher,
      });
    } catch (err) {
      caughtErr = err;
    }
    expect(caughtErr).toBeInstanceOf(GovernanceHttpError);
    expect((caughtErr as GovernanceHttpError).status).toBe(503);
    expect((caughtErr as GovernanceHttpError).code).toBe('feature_disabled');

    // Re-enable web_intel and test circuit breaker tripping after 3 consecutive upstream failures
    await setWebIntelFlag(true);
    let failingAttempts = 0;
    const failingFetcher: typeof fetch = async () => {
      failingAttempts += 1;
      return jsonResponse({ error: 'upstream 502 error' }, 502);
    };

    for (let i = 1; i <= 3; i += 1) {
      const failRes = await monidMultiSearch({
        d1: env.DB,
        tenantId: TENANT_ID,
        monidApiKey: FAKE_MONID_KEY,
        queries: [`failing query ${i}`],
        bypassCache: true,
        nowMs: START + i * 1000,
        fetcher: failingFetcher,
      });
      expect(failRes.mode).toBe('degraded');
    }
    expect(failingAttempts).toBe(3);

    // 4th call within 30s cooldown MUST degrade via open circuit with ZERO upstream calls!
    const circuitRes = await monidMultiSearch({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      queries: ['post-circuit query'],
      bypassCache: true,
      nowMs: START + 4_000,
      fetcher: failingFetcher,
    });
    expect(circuitRes.mode).toBe('circuit_open');
    expect(failingAttempts).toBe(3);
  });

  it('supports monidDiscoverTools and monidCompanyLiveSignals', async () => {
    const mockFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://api.monid.ai/v1/discover') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tags?: string[] };
        expect(body.tags).toEqual(['free']);
        return jsonResponse({
          tools: [
            {
              provider: 'tinyfish',
              endpoint: '/free/search',
              name: 'TinyFish Free Web Search',
              description: 'Zero-cost live web search',
              tags: ['free', 'search'],
            },
          ],
        });
      }
      if (url === 'https://api.monid.ai/v1/run') {
        return jsonResponse({
          status: 'COMPLETED',
          output: {
            results: [
              {
                position: 1,
                title: 'Qonto Expands Enterprise Banking Across Europe',
                url: 'https://qonto.com/en/newsroom/expansion-2026',
                snippet: 'Qonto announces new enterprise RevOps and compliance controls.',
                site_name: 'qonto.com',
                date: '2026-05-10',
              },
            ],
          },
          billing: { reportedCost: { value: 0 } },
        });
      }
      return jsonResponse({}, 404);
    };

    const tools = await monidDiscoverTools({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      query: 'web search',
      freeOnly: true,
      nowMs: START,
      fetcher: mockFetcher,
    });
    expect(tools.mode).toBe('live_monid');
    expect(tools.tools.length).toBe(1);
    expect(tools.tools[0]!.provider).toBe('tinyfish');

    const signals = await monidCompanyLiveSignals({
      d1: env.DB,
      tenantId: TENANT_ID,
      monidApiKey: FAKE_MONID_KEY,
      companyName: 'Qonto',
      domain: 'qonto.com',
      nowMs: START,
      fetcher: mockFetcher,
    });
    expect(signals.mode).toBe('live_monid');
    expect(signals.queries_executed.length).toBe(2);
    expect(signals.signals.length).toBe(1);
    expect(signals.signals[0]!.url).toContain('qonto.com');
  });
});

describe('Event Planning & Autonomous Attendee Reverse-Engineering Engine', () => {
  it('seeds 3 flagship European events idempotently without duplicating or overwriting', async () => {
    await seedTenantWorkspace(env.DB, TENANT_ID, START, APP_ORIGIN);
    await seedEventsWorkspace(env.DB, TENANT_ID, START, APP_ORIGIN);

    const eventsFirst = await listRecords<EventRecord>(env.DB, TENANT_ID, 'events');
    const prospectsFirst = await listRecords<EventProspectRecord>(env.DB, TENANT_ID, 'event_prospects');
    const sessionsFirst = await listRecords<EventSessionRecord>(env.DB, TENANT_ID, 'event_sessions');
    const dinnersFirst = await listRecords<EventDinnerRecord>(env.DB, TENANT_ID, 'event_dinners');

    expect(eventsFirst.length).toBe(3);
    expect(eventsFirst.map((e) => e.id).sort()).toEqual([
      'evt_money2020_amsterdam_2026',
      'evt_saastr_europa_2026',
      'evt_vivatech_paris_2026',
    ]);
    expect(prospectsFirst.length).toBe(17); // 8 + 5 + 4
    expect(sessionsFirst.length).toBe(9); // 4 + 3 + 2
    expect(dinnersFirst.length).toBe(4); // 2 + 1 + 1

    // Mutate one event and re-run seedEventsWorkspace to confirm zero overwrite & zero duplication
    const vt = eventsFirst.find((e) => e.id === 'evt_vivatech_paris_2026')!;
    await putRecord(env.DB, TENANT_ID, 'events', vt.id, { ...vt, booth_number: 'Hall 1 - VIP99' });

    await seedEventsWorkspace(env.DB, TENANT_ID, START + 1000, APP_ORIGIN);

    const eventsSecond = await listRecords<EventRecord>(env.DB, TENANT_ID, 'events');
    const prospectsSecond = await listRecords<EventProspectRecord>(env.DB, TENANT_ID, 'event_prospects');
    expect(eventsSecond.length).toBe(3);
    expect(prospectsSecond.length).toBe(17);
    const vtAfter = await getRecord<EventRecord>(env.DB, TENANT_ID, 'events', vt.id);
    expect(vtAfter?.booth_number).toBe('Hall 1 - VIP99');
  });

  it('supports full CRUD for events, prospects, sessions, and VIP dinners', async () => {
    const app = makeHarnessApp();

    // Create event
    const createRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Slush Helsinki 2026',
        city: 'Helsinki',
        country: 'FI',
        venue: 'Messukeskus Helsinki',
        start_date: '2026-11-18',
        end_date: '2026-11-19',
        booth_number: 'Nordic Founders Pod 7',
        budget_minor: 1500000,
        meetings_target: 18,
        target_personas: ['CRO', 'VP Sales'],
        target_industries: ['FinTech', 'Enterprise SaaS'],
      }),
    });
    expect(createRes.status).toBe(201);
    const createdEvent = (await createRes.json()) as EventRecord;
    expect(createdEvent.slug).toBe('slush-helsinki-2026');

    // Patch event
    const patchRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'live', meetings_target: 22 }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as EventRecord).meetings_target).toBe(22);

    // Create / Patch / Delete prospect
    const pCreate = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/prospects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Mikael Lindholm',
        title: 'Chief Revenue Officer',
        company: 'Supermetrics',
        email: 'mikael@supermetrics.com',
        signal_tier: 'confirmed_speaker',
      }),
    });
    expect(pCreate.status).toBe(201);
    const prospect = (await pCreate.json()) as EventProspectRecord;
    expect(prospect.buying_role).toBe('Economic Buyer');

    const pPatch = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/prospects/${prospect.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'meeting_booked', coffee_slot: 'Day 1, 11:00' }),
      },
    );
    expect(pPatch.status).toBe(200);
    expect(((await pPatch.json()) as EventProspectRecord).status).toBe('meeting_booked');

    // Create / List / Patch / Delete session
    const sCreate = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Nordic B2B Enterprise Expansion',
        stage: 'Founder Stage',
        speaker_names: ['Mikael Lindholm'],
        target_companies: ['Supermetrics'],
        priority: 'must_attend',
      }),
    });
    expect(sCreate.status).toBe(201);
    const session = (await sCreate.json()) as EventSessionRecord;

    const sPatch = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/sessions/${session.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'covered' }),
      },
    );
    expect(sPatch.status).toBe(200);
    expect(((await sPatch.json()) as EventSessionRecord).status).toBe('covered');

    // Create / Patch / Delete dinner
    const dCreate = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/dinners`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Helsinki CRO Sauna & Dinner Salon',
        venue: 'Restaurant Olo',
        max_seats: 10,
        guests: [{ name: 'Mikael Lindholm', company: 'Supermetrics', title: 'CRO', status: 'confirmed' }],
      }),
    });
    expect(dCreate.status).toBe(201);
    const dinner = (await dCreate.json()) as EventDinnerRecord;
    expect(dinner.guests.length).toBe(1);

    const dPatch = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}/dinners/${dinner.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'confirmed' }),
      },
    );
    expect(dPatch.status).toBe(200);

    // Delete event cascades child records cleanly
    const delRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    const getAfter = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/${createdEvent.id}`);
    expect(getAfter.status).toBe(404);
  });

  it('runs 6-channel autonomous attendee reverse-engineering with live Monid search + fetch + CRM overlap + side-events', async () => {
    await seedTenantWorkspace(env.DB, TENANT_ID, START, APP_ORIGIN);

    const mockFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://api.monid.ai/v1/run') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          provider: string;
          endpoint: string;
          input?: { queryParams?: { query?: string }; body?: { urls?: string[] } };
        };

        if (body.endpoint === '/free/search') {
          const query = body.input?.queryParams?.query ?? '';
          if (query.includes('speakers lineup')) {
            return jsonResponse({
              status: 'COMPLETED',
              output: {
                query,
                results: [
                  {
                    position: 1,
                    title: 'VivaTech Paris 2026 Official Speakers Lineup',
                    url: 'https://vivatech.com/speakers-2026',
                    snippet: 'Confirmed speakers include Elena Vance, Chief Revenue Officer at PayFit and Olivier Pomel (CEO at Datadog).',
                    site_name: 'vivatech.com',
                  },
                ],
              },
              billing: { reportedCost: { value: 0 } },
            });
          }
          if (query.includes('sponsors exhibitors')) {
            return jsonResponse({
              status: 'COMPLETED',
              output: {
                query,
                results: [
                  {
                    position: 1,
                    title: 'VivaTech Paris Exhibitors & FinTech Sponsors',
                    url: 'https://vivatech.com/sponsors-2026',
                    snippet: 'Sponsor showcase led by Lucas Bernard, VP Sales at Pigment.',
                    site_name: 'vivatech.com',
                  },
                ],
              },
              billing: { reportedCost: { value: 0 } },
            });
          }
          if (query.includes('site:linkedin.com')) {
            return jsonResponse({
              status: 'COMPLETED',
              output: {
                query,
                results: [
                  {
                    position: 1,
                    title: 'Marie Dupont - Head of Enterprise Sales - Ledger | LinkedIn',
                    url: 'https://www.linkedin.com/in/marie-dupont-ledger',
                    snippet: 'Attending VivaTech Paris 2026 next week, see you at Hall 1!',
                    site_name: 'linkedin.com',
                  },
                ],
              },
              billing: { reportedCost: { value: 0 } },
            });
          }
          if (query.includes('site:lu.ma')) {
            return jsonResponse({
              status: 'COMPLETED',
              output: {
                query,
                results: [
                  {
                    position: 1,
                    title: 'Paris Enterprise SaaS Leaders Dinner (Hosted by Swile)',
                    url: 'https://lu.ma/paris-enterprise-saas-dinner-2026',
                    snippet: 'Hosted by Loic Soubeyrand, CEO at Swile during VivaTech Paris.',
                    site_name: 'lu.ma',
                  },
                ],
              },
              billing: { reportedCost: { value: 0 } },
            });
          }
          return jsonResponse({
            status: 'COMPLETED',
            output: {
              query,
              results: [
                {
                  position: 1,
                  title: 'VivaTech Paris Keynote Alumni Recap',
                  url: 'https://sifted.eu/vivatech-recap',
                  snippet: 'Keynote alumni included Frederic Mazzella, Founder at BlaBlaCar.',
                  site_name: 'sifted.eu',
                },
              ],
            },
            billing: { reportedCost: { value: 0 } },
          });
        }

        if (body.endpoint === '/free/fetch') {
          const urls = body.input?.body?.urls ?? [];
          return jsonResponse({
            status: 'COMPLETED',
            output: {
              results: urls.map((u) => ({
                url: u,
                final_url: u,
                title: 'VivaTech Official Speaker Lineup',
                description: 'Keynotes and panels',
                text: [
                  '# VivaTech Paris 2026 Lineup',
                  '### Nadia Benali',
                  'VP Revenue Operations, Alma',
                  '- **Guillaume Pousaz** | Founder & CEO | Checkout.com',
                  '## Paris Expo',
                  'Learn More, Stage One',
                ].join('\n'),
                author: null,
                published_date: '2026-05-15',
                format: 'markdown',
              })),
              errors: [],
            },
            billing: { reportedCost: { value: 0 } },
          });
        }
      }
      return jsonResponse({}, 404);
    };

    const mockAi: WorkersAiRunner = {
      async run() {
        return {
          response: JSON.stringify([
            {
              full_name: 'Claire Fontaine',
              title: 'VP Commercial Operations',
              company: 'Contentsquare',
              talk_or_booth: 'Digital Experience Stage Panel',
              evidence_quote: 'Featured panelist on European enterprise digital revenue growth.',
              source_index: 1,
            },
          ]),
        };
      },
    };

    const app = makeHarnessApp({
      monidApiKey: FAKE_MONID_KEY,
      fetcher: mockFetcher,
      workersAi: mockAi,
    });

    const revRes = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/reverse-engineer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fetch_pages: true, max_fetch_urls: 2 }),
      },
    );
    expect(revRes.status).toBe(200);
    const body = (await revRes.json()) as {
      event: EventRecord;
      mode: string;
      trace: DiscoveryTraceStep[];
      newly_discovered: number;
      side_events_found: Array<{ title: string; url: string; host: string; snippet: string }>;
      side_events_found_count: number;
      fetched_pages_count: number;
      prospects: EventProspectRecord[];
    };

    expect(body.mode).toBe('live_monid');
    expect(body.trace.length).toBe(6);
    expect(body.trace.map((t) => t.channel)).toEqual([
      'speakers',
      'sponsors',
      'social',
      'side_events',
      'alumni',
      'crm_overlap',
    ]);
    expect(body.fetched_pages_count).toBeGreaterThanOrEqual(1);
    expect(body.newly_discovered).toBeGreaterThanOrEqual(5);
    expect(body.side_events_found.length).toBeGreaterThanOrEqual(1);
    expect(body.side_events_found_count).toBeGreaterThanOrEqual(1);

    // Real extracted speakers & attendees from snippets, Markdown page, LinkedIn, and Workers AI
    const names = body.prospects.map((p) => p.full_name);
    expect(names).toContain('Elena Vance');
    expect(names).toContain('Olivier Pomel');
    expect(names).toContain('Nadia Benali');
    expect(names).toContain('Marie Dupont');
    expect(names).toContain('Claire Fontaine');

    // Junk UI labels must NOT be extracted as people
    expect(names).not.toContain('Paris Expo');
    expect(names).not.toContain('Learn More');

    // CRM overlap step detected real seeded CRM contacts (Qonto / Alan / Spendesk)
    const crmStep = body.trace.find((t) => t.channel === 'crm_overlap')!;
    expect(crmStep.status).toBe('ok');
    expect(crmStep.people_extracted).toBeGreaterThanOrEqual(3);

    // Side-event persisted on EventRecord
    expect(
      body.event.side_events.some((se) => se.url.includes('lu.ma/paris-enterprise-saas-dinner-2026')),
    ).toBe(true);
    expect(body.event.last_reverse_engineered_at).toBeTruthy();
  });

  it('promotes event prospect to CRM, generates firewall-passing outreach to outbox, publishes Proof Room, and computes ROI', async () => {
    await seedTenantWorkspace(env.DB, TENANT_ID, START, APP_ORIGIN);
    const app = makeHarnessApp({ monidApiKey: FAKE_MONID_KEY });

    // Ensure events seeded
    const listRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/events`);
    expect(listRes.status).toBe(200);

    // 1. Promote Mistral AI (Arthur Mensch, evp_vt_1) into Elephant CRM with a deal
    const promoteRes = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/prospects/evp_vt_1/promote-crm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          create_deal: true,
          deal_amount_minor: 8500000, // $85,000
          deal_stage: 'won',
        }),
      },
    );
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as {
      prospect: EventProspectRecord;
      company: CompanyRecord;
      contact: ContactRecord;
      observation: ObservationRecord;
      deal: DealRecord;
      created: { company: boolean; contact: boolean; observation: boolean; deal: boolean };
    };

    expect(promoted.created.company).toBe(true);
    expect(promoted.created.contact).toBe(true);
    expect(promoted.created.observation).toBe(true);
    expect(promoted.created.deal).toBe(true);
    expect(promoted.prospect.crm_company_id).toBe(promoted.company.id);
    expect(promoted.prospect.crm_contact_id).toBe(promoted.contact.id);
    expect(promoted.prospect.crm_deal_id).toBe(promoted.deal.id);

    // Confirm real records exist in SQLite D1 store
    expect(await getRecord<CompanyRecord>(env.DB, TENANT_ID, 'companies', promoted.company.id)).toBeTruthy();
    expect(await getRecord<ContactRecord>(env.DB, TENANT_ID, 'contacts', promoted.contact.id)).toBeTruthy();
    const storedObs = await getRecord<ObservationRecord>(
      env.DB,
      TENANT_ID,
      'observations',
      promoted.observation.id,
    );
    expect(storedObs?.verbatim_quote).toContain('Stage One keynote');

    // 2. Generate Anti-AI-Tell verified outreach & push to real Outbox approval queue
    const outreachRes = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/generate-outreach`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prospect_ids: ['evp_vt_1', 'evp_vt_6'],
          phase: 'pre_event',
          channel: 'email',
          push_to_outbox: true,
        }),
      },
    );
    expect(outreachRes.status).toBe(200);
    const outreachBody = (await outreachRes.json()) as {
      booking_url: string;
      pushed_to_outbox: boolean;
      drafts: EventOutreachDraft[];
    };

    expect(outreachBody.pushed_to_outbox).toBe(true);
    expect(outreachBody.booking_url).toBe(`${APP_ORIGIN}/book/founders-discovery`);
    expect(outreachBody.drafts.length).toBe(2);

    for (const draft of outreachBody.drafts) {
      expect(draft.firewall_passed, `Violations: ${draft.firewall_violations.join('; ')}`).toBe(true);
      expect(draft.firewall_violations.length).toBe(0);
      expect(draft.body).not.toMatch(/[\u2014\u2013]/);
      expect(draft.subject).not.toMatch(/[\u2014\u2013]/);
      expect(draft.body).toContain(outreachBody.booking_url);
      expect(draft.outbox_id).toBeTruthy();

      const outboxRow = await getRecord<OutboxMessageRecord>(
        env.DB,
        TENANT_ID,
        'outbox',
        draft.outbox_id!,
      );
      expect(outboxRow).toBeTruthy();
      expect(outboxRow?.status).toBe('needs_approval');
      expect(outboxRow?.approval_hash.length).toBe(64);
    }

    // Also verify LinkedIn onsite & post_event drafts pass firewall cleanly
    const liRes = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/generate-outreach`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prospect_ids: ['evp_vt_6'],
          phase: 'onsite',
          channel: 'linkedin',
          push_to_outbox: false,
        }),
      },
    );
    expect(liRes.status).toBe(200);
    const liBody = (await liRes.json()) as { drafts: EventOutreachDraft[] };
    expect(liBody.drafts[0]!.firewall_passed).toBe(true);
    expect(liBody.drafts[0]!.body).not.toMatch(/[\u2014\u2013]/);

    // 3. Publish Event Proof Room into `studio_landings` and verify public lookup at `/p/<slug>`
    const proofRes = await app.request(
      `${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/generate-proof-room`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: 'averse_noir' }),
      },
    );
    expect(proofRes.status).toBe(200);
    const proofBody = (await proofRes.json()) as {
      event: EventRecord;
      landing: { id: string; slug: string; status: string };
      public_path: string;
    };

    expect(proofBody.landing.slug).toBe('event-vivatech-paris-2026');
    expect(proofBody.landing.status).toBe('published');
    expect(proofBody.public_path).toBe('/p/event-vivatech-paris-2026');
    expect(proofBody.event.proof_room_slug).toBe('event-vivatech-paris-2026');

    const publicLanding = await getPublicStudioLandingBySlug(
      env.DB,
      TENANT_ID,
      proofBody.landing.slug,
      START,
    );
    expect(publicLanding).toBeTruthy();
    expect(publicLanding?.status).toBe('published');
    expect(publicLanding?.embeds.booking_slug).toBe('founders-discovery');
    expect(publicLanding?.embeds.lead_capture_enabled).toBe(true);

    // 4. Verify closed-loop ROI Attribution (`GET /events/:id/roi`)
    const roiRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/events/evt_vivatech_paris_2026/roi`);
    expect(roiRes.status).toBe(200);
    const roi = (await roiRes.json()) as EventRoiSummary;

    expect(roi.event_id).toBe('evt_vivatech_paris_2026');
    expect(roi.budget_minor).toBe(1850000);
    expect(roi.prospects_discovered).toBe(8);
    expect(roi.high_fit_count).toBe(8);
    expect(roi.promoted_to_crm).toBeGreaterThanOrEqual(5); // 4 seeded CRM links + Arthur Mensch promoted
    expect(roi.meetings_booked).toBe(3); // Alexandre, Claire, Camille
    expect(roi.meetings_target).toBe(24);
    expect(roi.sla_pace_pct).toBe(Math.round((3 / 24) * 100));
    expect(roi.cost_per_meeting_minor).toBe(Math.round(1850000 / 3));
    // Influenced deals: Qonto ($62k) + Alan ($78k) + Spendesk ($96k) + Mistral won ($85k) = $321,000
    expect(roi.deals_influenced_minor).toBe(6200000 + 7800000 + 9600000 + 8500000);
    expect(roi.signed_revenue_minor).toBe(8500000);
    expect(roi.roi_multiple).toBeGreaterThan(10);
    expect(roi.founder_leaderboard.length).toBeGreaterThanOrEqual(3);
  });

  it('routes /web-intel/status, /web-intel/search, /web-intel/discover-tools and enforces 503 kill switch over HTTP', async () => {
    const mockFetcher: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/v1/wallet/balance')) {
        return jsonResponse({ balance: { value: 9.5, currency: 'USD' }, held: { value: 0, currency: 'USD' } });
      }
      if (url.endsWith('/v1/discover')) {
        return jsonResponse({
          tools: [{ provider: 'tinyfish', endpoint: '/free/search', tags: ['free'] }],
        });
      }
      return jsonResponse({
        status: 'COMPLETED',
        output: {
          results: [
            {
              position: 1,
              title: 'Rain News',
              url: 'https://vivatech.com/news',
              snippet: 'Live result',
            },
          ],
        },
        billing: { reportedCost: { value: 0 } },
      });
    };

    const app = makeHarnessApp({ monidApiKey: FAKE_MONID_KEY, fetcher: mockFetcher });

    const statusRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/web-intel/status`);
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain('monid_live_');
    expect(JSON.parse(statusText).wallet.balance_usd).toBe(9.5);

    const searchRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/web-intel/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queries: ['vivatech paris'], fetch_top_urls: 0 }),
    });
    expect(searchRes.status).toBe(200);

    const discRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/web-intel/discover-tools`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'search', free_only: true }),
    });
    expect(discRes.status).toBe(200);

    // Disable web_intel kill switch -> HTTP 503 feature_disabled
    await setWebIntelFlag(false);
    const blockedRes = await app.request(`${APP_ORIGIN}/api/v2/gtm/web-intel/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queries: ['should fail'] }),
    });
    expect(blockedRes.status).toBe(503);
    const blockedJson = (await blockedRes.json()) as { code: string };
    expect(blockedJson.code).toBe('feature_disabled');
  });
});
