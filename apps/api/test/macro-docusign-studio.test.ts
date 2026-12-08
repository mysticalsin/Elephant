import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { csrfHeaders, ORIGIN, testConfig, testDeps } from './helpers.js';

const START = 1_735_000_000_000;
const TONY = 'tony.walteur@gmail.com';
const PASSCODE = 'elephant-test-macro-os-9988';
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function elephantApp() {
  const deps = testDeps({
    clock: { now: () => START },
    config: testConfig({
      ALLOWED_EMAILS: TONY,
      ADMIN_EMAILS: TONY,
      BOOTSTRAP_ADMIN_EMAIL: TONY,
      PRIVATE_ONLY: 'true',
      AUTH_PROVIDER: 'passcode',
      PRIVATE_ACCESS_PASSCODE: PASSCODE,
    }),
    gtmV2Proxy: {
      embedded: true,
      tenantId: 'local',
    },
  });
  return { app: createApp(deps), deps };
}

async function signInTony(app: ReturnType<typeof createApp>): Promise<string> {
  const res = await app.request(`${ORIGIN}/api/auth/passcode/verify`, {
    method: 'POST',
    headers: {
      ...csrfHeaders,
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.50',
    },
    body: JSON.stringify({ email: TONY, passcode: PASSCODE }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Expected session cookie from passcode verify');
  return cookie;
}

beforeEach(async () => {
  await env.DB.batch(
    ['sessions', 'rate_limits', 'audit_log', 'users'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta').run().catch(() => undefined);
});

describe('Elephant Macro OS, DocuSign, LM Studio CSP & Studio Landings', () => {
  it('enforces targeted LM Studio CSP on private staff routes only and never on public routes', async () => {
    const { app } = elephantApp();

    const staffHome = await app.request(`${ORIGIN}/`);
    const staffCsp = staffHome.headers.get('content-security-policy') ?? '';
    expect(staffCsp).toContain('http://localhost:1234');
    expect(staffCsp).toContain('http://127.0.0.1:1234');

    for (const pubPath of [
      '/s/abc123',
      '/p/rain-northwind-cloud',
      '/book/founders-discovery',
      '/esign/rain_northwind_order_demo_2026',
      '/api/public/meta',
    ]) {
      const res = await app.request(`${ORIGIN}${pubPath}`);
      const csp = res.headers.get('content-security-policy') ?? '';
      expect(csp, pubPath).toContain("connect-src 'self';");
      expect(csp, pubPath).not.toContain('localhost:1234');
    }

    const esignPage = await app.request(`${ORIGIN}/esign/rain_northwind_order_demo_2026`);
    expect(esignPage.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('powers Macro Chat (@Selix + message-to-task), Docs /prompt, Calendar, and @mentions graph', async () => {
    const { app } = elephantApp();
    const cookie = await signInTony(app);
    const authHeaders = { Cookie: cookie, ...csrfHeaders, 'Content-Type': 'application/json' };

    const chanRes = await app.request(`${ORIGIN}/api/v2/gtm/macro/channels`, {
      headers: { Cookie: cookie },
    });
    expect(chanRes.status).toBe(200);
    const channels = (await chanRes.json()) as { id: string; name: string }[];
    expect(channels.some((ch) => ch.id === 'chan_deals')).toBe(true);
    expect(channels.some((ch) => ch.id === 'chan_wins')).toBe(true);

    const postRes = await app.request(`${ORIGIN}/api/v2/gtm/macro/channels/chan_deals/messages`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ body: '@Selix summarize pipeline priorities for Northwind Cloud' }),
    });
    expect(postRes.status).toBe(201);
    const posted = (await postRes.json()) as {
      message: { id: string };
      ai_reply: { id: string; body: string } | null;
    };
    expect(posted.message.id).toBeTruthy();
    expect(posted.ai_reply).not.toBeNull();
    expect(posted.ai_reply?.body.length).toBeGreaterThan(20);

    const taskRes = await app.request(
      `${ORIGIN}/api/v2/gtm/macro/messages/${posted.message.id}/to-task`,
      { method: 'POST', headers: authHeaders, body: JSON.stringify({}) },
    );
    expect(taskRes.status).toBe(201);

    const mentionRes = await app.request(
      `${ORIGIN}/api/v2/gtm/macro/mentions/search?q=Northwind`,
      { headers: { Cookie: cookie } },
    );
    expect(mentionRes.status).toBe(200);
    const mentionBody = (await mentionRes.json()) as
      | { items?: { kind: string; label: string }[] }
      | { kind: string; label: string }[];
    const mentionList = Array.isArray(mentionBody) ? mentionBody : (mentionBody.items ?? []);
    expect(mentionList.length).toBeGreaterThan(0);
  });

  it('completes a public DocuSign envelope under PRIVATE_ONLY=true, seals SHA-256 certificate, and posts to #wins', async () => {
    const { app } = elephantApp();
    const cookie = await signInTony(app);

    // Seed workspace via authenticated studio list
    const listRes = await app.request(`${ORIGIN}/api/v2/gtm/sign/envelopes`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { envelopes: { id: string; status: string }[] };
    expect(listBody.envelopes.length).toBeGreaterThanOrEqual(3);

    // Anonymous signer opens seeded sent envelope cleanly under PRIVATE_ONLY=true
    const token = 'rain_northwind_order_demo_2026';
    const pubGet = await app.request(`${ORIGIN}/api/public/sign/${token}`);
    expect(pubGet.status).toBe(200);
    const pubPayload = (await pubGet.json()) as {
      title: string;
      fields_for_signer: { id: string; kind: string; required: boolean }[];
    };
    expect(pubPayload.title).toContain('Northwind');

    const fieldValues: Record<string, string | boolean> = {};
    for (const field of pubPayload.fields_for_signer) {
      if (field.kind === 'checkbox') fieldValues[field.id] = true;
      else if (field.kind === 'date') fieldValues[field.id] = '2026-12-08';
      else if (field.kind === 'signature' || field.kind === 'initials') {
        fieldValues[field.id] = TINY_PNG_DATA_URL;
      } else {
        fieldValues[field.id] = 'VP Platform Engineering';
      }
    }

    const completeRes = await app.request(`${ORIGIN}/api/public/sign/${token}/complete`, {
      method: 'POST',
      headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        consent_accepted: true,
        signature_data_url: TINY_PNG_DATA_URL,
        signature_type: 'drawn',
        typed_name: 'Clara Lindqvist',
        field_values: fieldValues,
      }),
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as {
      ok: boolean;
      envelope_status: string;
      completion_sha256: string;
    };
    expect(completed.ok).toBe(true);
    expect(completed.envelope_status).toBe('signed');
    expect(completed.completion_sha256).toMatch(/^[a-f0-9]{64}$/);

    // Verify celebration posted to #wins
    const winsRes = await app.request(`${ORIGIN}/api/v2/gtm/macro/channels/chan_wins/messages`, {
      headers: { Cookie: cookie },
    });
    expect(winsRes.status).toBe(200);
    const winsText = await winsRes.text();
    expect(winsText).toContain('Northwind');
  });

  it('serves published Studio Landings publicly under PRIVATE_ONLY=true and captures leads into CRM', async () => {
    const { app } = elephantApp();
    const cookie = await signInTony(app);

    // Initialize workspace
    const landingsRes = await app.request(`${ORIGIN}/api/v2/gtm/landings`, {
      headers: { Cookie: cookie },
    });
    expect(landingsRes.status).toBe(200);

    // Public visitor loads flagship Rain landing
    const pubLanding = await app.request(
      `${ORIGIN}/api/public/studio-landings/rain-northwind-cloud`,
    );
    expect(pubLanding.status).toBe(200);
    const landingBody = (await pubLanding.json()) as { slug: string; theme: string };
    expect(landingBody.slug).toBe('rain-northwind-cloud');

    // Public visitor submits CRM lead form
    const leadRes = await app.request(
      `${ORIGIN}/api/public/studio-landings/rain-northwind-cloud/lead`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Soren Lind',
          email: 'soren@nordic-energy.io',
          company: 'Nordic Energy',
          role: 'Chief Operating Officer',
          note: 'Interested in a 6-week Rain AI rollout.',
        }),
      },
    );
    expect(leadRes.status).toBe(201);

    // Verify lead appears in CRM contacts
    const contactsRes = await app.request(`${ORIGIN}/api/v2/gtm/crm/contacts`, {
      headers: { Cookie: cookie },
    });
    expect(contactsRes.status).toBe(200);
    expect(await contactsRes.text()).toContain('soren@nordic-energy.io');
  });
});
