import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_IDS, SECTIONS, type AccessVerifier } from '@vision/core';
import { createDb, users } from '@vision/db';
import { buildAdminSigninLink } from '../scripts/admin-link.js';
import { csrfHeaders, ORIGIN, testApp, testConfig } from './helpers.js';

const START = 1_700_000_000_000;
const db = createDb(env.DB);
const time = { now: START };
const clock = { now: () => time.now };

const TONY = 'tony.walteur@gmail.com';
const VINCENT = 'vincent@partner.example';
const YANEZ = 'yanez@partner.example';
const ALLOWED_THREE = [TONY, VINCENT, YANEZ] as const;

const GTM_SECTIONS = [
  'gtm.crm',
  'gtm.outreach',
  'gtm.inbox',
  'gtm.agent',
  'gtm.connections',
  'gtm.skills',
  'gtm.analytics',
] as const;

const LOCKDOWN_VARS = {
  ALLOWED_EMAILS: ALLOWED_THREE.join(','),
  ADMIN_EMAILS: ALLOWED_THREE.join(','),
  BOOTSTRAP_ADMIN_EMAIL: TONY,
  PRIVATE_ONLY: 'true',
};

const AUD_STAFF = 'elephant-staff-aud-0123456789abcdef0123456789';
const AUD_VIEWER = 'elephant-viewer-aud-0123456789abcdef012345678';
const ACCESS_LOCKDOWN_VARS = {
  ...LOCKDOWN_VARS,
  AUTH_PROVIDER: 'cloudflare-access',
  ACCESS_TEAM_DOMAIN: 'tony-walteur.cloudflareaccess.com',
  ACCESS_AUD_STAFF: AUD_STAFF,
  ACCESS_AUD_VIEWER: AUD_VIEWER,
};

const fakeAccessVerifier: AccessVerifier = {
  async verify(token, audience) {
    const [aud, email] = token.split('|');
    return aud === audience && email ? email.toLowerCase() : null;
  },
};

const staffToken = (email: string) => `${AUD_STAFF}|${email}`;
const NOT_ALLOWED_REDIRECT = '/sign-in?error=not_allowed';

type App = ReturnType<typeof testApp>;

beforeEach(async () => {
  time.now = START;
  await env.DB.batch(
    ['sessions', 'otp_challenges', 'dev_outbox', 'rate_limits', 'audit_log', 'users'].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  // Ensure mantu.com is explicitly present in allowed_domains so domain-bypass tests prove
  // ALLOWED_EMAILS ignores allowed_domains completely.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO allowed_domains (domain, created_at) VALUES ('mantu.com', 1)`,
  ).run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function post(app: App, path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      ...csrfHeaders,
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.42',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function get(app: App, path: string, headers: Record<string, string> = {}) {
  return app.request(`${ORIGIN}${path}`, {
    headers: { 'CF-Connecting-IP': '203.0.113.42', ...headers },
  });
}

async function outbox() {
  const { results } = await env.DB.prepare(
    'SELECT to_email, subject, text FROM dev_outbox ORDER BY rowid',
  ).all<{ to_email: string; subject: string; text: string }>();
  return results;
}

async function latestCode(email: string): Promise<string> {
  const rows = (await outbox()).filter((m) => m.to_email === email);
  const match = /\b(\d{6})\b/.exec(rows.at(-1)?.text ?? '');
  if (!match?.[1]) throw new Error(`no code emailed to ${email}`);
  return match[1];
}

const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0];

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n;

async function signInOtp(app: App, email: string) {
  const reqRes = await post(app, '/api/auth/otp/request', { email });
  expect(reqRes.status).toBe(202);
  const code = await latestCode(email.trim().toLowerCase());
  const verifyRes = await post(app, '/api/auth/otp/verify', { email, code });
  expect(verifyRes.status).toBe(200);
  const cookie = cookieOf(verifyRes);
  if (!cookie) throw new Error('expected session cookie');
  const body = (await verifyRes.json()) as {
    user: {
      id: string;
      email: string;
      role: string;
      sections: string[];
      roles: { id: string; name: string }[];
    };
  };
  return { cookie, user: body.user };
}

describe('strict exact-email 3-person allowlist lockdown (OTP)', () => {
  it('allows Tony, Vincent, and Yanez via OTP and grants role=admin with all 7 gtm.* sections immediately', async () => {
    const app = testApp({ clock, config: testConfig(LOCKDOWN_VARS) });

    for (const email of ALLOWED_THREE) {
      const { cookie, user } = await signInOtp(app, email);
      expect(user.email).toBe(email);
      expect(user.role).toBe('admin');
      expect(user.roles).toEqual([{ id: ROLE_IDS.admin, name: 'Admin' }]);
      for (const section of GTM_SECTIONS) {
        expect(user.sections, `${email} must have ${section}`).toContain(section);
      }
      expect(user.sections).toEqual(expect.arrayContaining([...SECTIONS]));

      const meRes = await get(app, '/api/me', { Cookie: cookie });
      expect(meRes.status).toBe(200);
      const meBody = (await meRes.json()) as { user: { email: string; role: string; sections: string[] } };
      expect(meBody.user.email).toBe(email);
      expect(meBody.user.role).toBe('admin');
      for (const section of GTM_SECTIONS) {
        expect(meBody.user.sections).toContain(section);
      }

      const dbRow = await users.findByEmail(db, email);
      expect(dbRow?.role).toBe('admin');
    }
  });

  it('rejects stranger@gmail.com (no OTP sent, verify fails 400, no user or session created)', async () => {
    const app = testApp({ clock, config: testConfig(LOCKDOWN_VARS) });

    const reqRes = await post(app, '/api/auth/otp/request', { email: 'stranger@gmail.com' });
    expect(reqRes.status).toBe(202);
    expect(await outbox()).toEqual([]);
    expect(await count('otp_challenges')).toBe(0);

    const verifyRes = await post(app, '/api/auth/otp/verify', {
      email: 'stranger@gmail.com',
      code: '123456',
    });
    expect(verifyRes.status).toBe(400);
    expect(verifyRes.headers.get('set-cookie')).toBeNull();
    expect(await users.findByEmail(db, 'stranger@gmail.com')).toBeNull();
    expect(await count('sessions')).toBe(0);
  });

  it('rejects employee@mantu.com even though mantu.com is in D1 allowed_domains', async () => {
    const allowedDomainRow = await env.DB.prepare(
      `SELECT domain FROM allowed_domains WHERE domain = 'mantu.com'`,
    ).first<{ domain: string }>();
    expect(allowedDomainRow?.domain).toBe('mantu.com');

    const app = testApp({ clock, config: testConfig(LOCKDOWN_VARS) });

    const reqRes = await post(app, '/api/auth/otp/request', { email: 'employee@mantu.com' });
    expect(reqRes.status).toBe(202);
    expect(await outbox()).toEqual([]);
    expect(await count('otp_challenges')).toBe(0);

    const verifyRes = await post(app, '/api/auth/otp/verify', {
      email: 'employee@mantu.com',
      code: '654321',
    });
    expect(verifyRes.status).toBe(400);
    expect(verifyRes.headers.get('set-cookie')).toBeNull();
    expect(await users.findByEmail(db, 'employee@mantu.com')).toBeNull();
    expect(await count('sessions')).toBe(0);
  });

  it('allows any ADMIN_EMAILS user to bootstrap via POST /api/auth/link/:token while rejecting non-allowlisted addresses', async () => {
    const app = testApp({ clock, config: testConfig(LOCKDOWN_VARS) });

    // Vincent is in ADMIN_EMAILS & ALLOWED_EMAILS (not BOOTSTRAP_ADMIN_EMAIL) and does not exist in DB yet.
    const vincentLink = await buildAdminSigninLink({ email: VINCENT, origin: ORIGIN, now: START });
    await env.DB.prepare(vincentLink.sql).run();

    const redeemVincent = await app.request(vincentLink.url, {
      method: 'POST',
      headers: csrfHeaders,
    });
    expect(redeemVincent.status).toBe(200);
    const vincentBody = (await redeemVincent.json()) as {
      user: { email: string; role: string; sections: string[] };
    };
    expect(vincentBody.user.email).toBe(VINCENT);
    expect(vincentBody.user.role).toBe('admin');
    for (const section of GTM_SECTIONS) {
      expect(vincentBody.user.sections).toContain(section);
    }

    // Even if an outsider already had an admin row in DB, strict ALLOWED_EMAILS lockdown blocks link redemption.
    await users.create(db, { email: 'employee@mantu.com', role: 'admin', createdAt: START });
    const outsiderLink = await buildAdminSigninLink({
      email: 'employee@mantu.com',
      origin: ORIGIN,
      now: START,
    });
    await env.DB.prepare(outsiderLink.sql).run();

    const redeemOutsider = await app.request(outsiderLink.url, {
      method: 'POST',
      headers: csrfHeaders,
    });
    expect(redeemOutsider.status).toBe(400);
    expect(redeemOutsider.headers.get('set-cookie')).toBeNull();
  });
});

describe('strict exact-email 3-person allowlist lockdown (Cloudflare Access /auth/staff)', () => {
  it('allows the exact 3 emails (creating each as admin with all gtm.* sections) and redirects outsiders to /sign-in?error=not_allowed', async () => {
    const app = testApp({
      clock,
      config: testConfig(ACCESS_LOCKDOWN_VARS),
      accessVerifier: fakeAccessVerifier,
    });

    for (const email of ALLOWED_THREE) {
      const res = await get(app, '/auth/staff?next=/gtm', {
        'Cf-Access-Jwt-Assertion': staffToken(email.toUpperCase()),
      });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/gtm');
      const cookie = cookieOf(res);
      expect(cookie).toBeTruthy();

      const me = await get(app, '/api/me', { Cookie: cookie! });
      expect(me.status).toBe(200);
      const body = (await me.json()) as { user: { email: string; role: string; sections: string[] } };
      expect(body.user.email).toBe(email);
      expect(body.user.role).toBe('admin');
      for (const section of GTM_SECTIONS) {
        expect(body.user.sections).toContain(section);
      }

      const dbRow = await users.findByEmail(db, email);
      expect(dbRow?.role).toBe('admin');
    }

    for (const outsider of ['stranger@gmail.com', 'employee@mantu.com']) {
      const refused = await get(app, '/auth/staff', {
        'Cf-Access-Jwt-Assertion': staffToken(outsider),
      });
      expect(refused.status).toBe(302);
      expect(refused.headers.get('location')).toBe(NOT_ALLOWED_REDIRECT);
      expect(refused.headers.get('set-cookie')).toBeNull();
      expect(await users.findByEmail(db, outsider)).toBeNull();
    }
  });
});

describe('PRIVATE_ONLY=true lockdown on /api/public/*', () => {
  it('keeps GET /api/public/meta open (200) while failing closed (401) on /api/public/gtm/personalize and /api/public/solutions', async () => {
    const app = testApp({ clock, config: testConfig(LOCKDOWN_VARS) });

    const meta = await get(app, '/api/public/meta');
    expect(meta.status).toBe(200);
    expect(await meta.json()).toMatchObject({ authProvider: 'otp' });

    const personalize = await get(app, '/api/public/gtm/personalize?domain=acme.example');
    expect(personalize.status).toBe(401);
    expect(await personalize.json()).toMatchObject({ error: { code: 'unauthenticated' } });

    const solutions = await get(app, '/api/public/solutions');
    expect(solutions.status).toBe(401);
    expect(await solutions.json()).toMatchObject({ error: { code: 'unauthenticated' } });

    const gtmSolutions = await get(app, '/api/public/gtm/solutions');
    expect(gtmSolutions.status).toBe(401);
    expect(await gtmSolutions.json()).toMatchObject({ error: { code: 'unauthenticated' } });

    // Authenticated allowlisted user CAN access the gated public endpoints cleanly.
    const { cookie } = await signInOtp(app, TONY);
    const authedPersonalize = await get(app, '/api/public/gtm/personalize?domain=acme.example', {
      Cookie: cookie,
    });
    expect(authedPersonalize.status).toBe(200);

    const authedGtmSolutions = await get(app, '/api/public/gtm/solutions', { Cookie: cookie });
    expect(authedGtmSolutions.status).toBe(200);
  });

  it('keeps /api/auth/config, /api/health, and signed machine routes (/webhooks/*, /mcp/v1) operational under PRIVATE_ONLY=true', async () => {
    const forwarded: string[] = [];
    const app = testApp({
      clock,
      config: testConfig(LOCKDOWN_VARS),
      gtmV2Proxy: {
        coreUrl: 'https://gtm-core.internal',
        hmacSecret: 'edge-secret-key-for-lockdown-tests!',
        fetcher: async (input) => {
          forwarded.push(typeof input === 'string' ? input : input.toString());
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      },
    });

    expect((await get(app, '/api/auth/config')).status).toBe(200);
    expect((await get(app, '/api/health')).status).toBe(200);

    const webhookRes = await app.request(`${ORIGIN}/webhooks/cal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cal-signature-256': 'sig' },
      body: '{"event":"booking.created"}',
    });
    expect(webhookRes.status).toBe(200);

    const mcpRes = await app.request(`${ORIGIN}/mcp/v1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer machine-token' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });
    expect(mcpRes.status).toBe(200);
    expect(forwarded).toEqual([
      'https://gtm-core.internal/webhooks/cal',
      'https://gtm-core.internal/mcp/v1',
    ]);
  });

  it('preserves default Vision behavior (anonymous /api/public/gtm/personalize = 200) when PRIVATE_ONLY is unset', async () => {
    const app = testApp({ clock });
    const res = await get(app, '/api/public/gtm/personalize?domain=acme.example');
    expect(res.status).toBe(200);
  });
});

describe('strict exact-email 3-person allowlist lockdown (AUTH_PROVIDER=passcode)', () => {
  const PASSCODE = 'elephant-test-passcode-99887766';
  const PASSCODE_LOCKDOWN_VARS = {
    ...LOCKDOWN_VARS,
    AUTH_PROVIDER: 'passcode',
    PRIVATE_ACCESS_PASSCODE: PASSCODE,
  };

  it('allows Tony, Vincent, and Yanez via POST /api/auth/passcode/verify, disables OTP routes, and exposes authProvider=passcode', async () => {
    const app = testApp({ clock, config: testConfig(PASSCODE_LOCKDOWN_VARS) });

    const cfg = await get(app, '/api/auth/config');
    expect(cfg.status).toBe(200);
    expect(await cfg.json()).toEqual({ authProvider: 'passcode' });

    const meta = await get(app, '/api/public/meta');
    expect(meta.status).toBe(200);
    const metaBody = await meta.json();
    expect(metaBody).toMatchObject({ authProvider: 'passcode' });
    expect(JSON.stringify(metaBody)).not.toContain(PASSCODE);

    // OTP routes must be disabled (404) so nothing pretends to send an email.
    expect((await post(app, '/api/auth/otp/request', { email: TONY })).status).toBe(404);
    expect((await post(app, '/api/auth/otp/verify', { email: TONY, code: '123456' })).status).toBe(
      404,
    );

    for (const email of ALLOWED_THREE) {
      const verifyRes = await post(app, '/api/auth/passcode/verify', {
        email: ` ${email.toUpperCase()} `,
        passcode: ` ${PASSCODE} `,
      });
      expect(verifyRes.status).toBe(200);
      const cookie = cookieOf(verifyRes);
      expect(cookie).toBeTruthy();
      const body = (await verifyRes.json()) as {
        user: { email: string; role: string; sections: string[] };
      };
      expect(body.user.email).toBe(email);
      expect(body.user.role).toBe('admin');
      for (const section of GTM_SECTIONS) {
        expect(body.user.sections).toContain(section);
      }

      const meRes = await get(app, '/api/me', { Cookie: cookie! });
      expect(meRes.status).toBe(200);
      expect((await meRes.json()) as { user: { email: string } }).toMatchObject({
        user: { email },
      });
    }
  });

  it('returns identical 400 error for wrong passcode, non-allowlisted email, and disabled account (no enumeration)', async () => {
    const app = testApp({ clock, config: testConfig(PASSCODE_LOCKDOWN_VARS) });

    const wrongCode = await post(app, '/api/auth/passcode/verify', {
      email: TONY,
      passcode: 'wrong-passcode-attempt-0000',
    });
    expect(wrongCode.status).toBe(400);
    expect(wrongCode.headers.get('set-cookie')).toBeNull();
    const wrongCodeBody = await wrongCode.json();

    const stranger = await post(app, '/api/auth/passcode/verify', {
      email: 'stranger@gmail.com',
      passcode: PASSCODE,
    });
    expect(stranger.status).toBe(400);
    expect(stranger.headers.get('set-cookie')).toBeNull();
    expect(await stranger.json()).toEqual(wrongCodeBody);
    expect(await users.findByEmail(db, 'stranger@gmail.com')).toBeNull();

    const mantu = await post(app, '/api/auth/passcode/verify', {
      email: 'employee@mantu.com',
      passcode: PASSCODE,
    });
    expect(mantu.status).toBe(400);
    expect(await mantu.json()).toEqual(wrongCodeBody);
    expect(await users.findByEmail(db, 'employee@mantu.com')).toBeNull();

    // Disabled allowlisted account is also refused with the exact same error.
    const disabled = await users.create(db, { email: YANEZ, role: 'admin', createdAt: START });
    await env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?')
      .bind(START + 1, disabled.id)
      .run();
    const disabledRes = await post(app, '/api/auth/passcode/verify', {
      email: YANEZ,
      passcode: PASSCODE,
    });
    expect(disabledRes.status).toBe(400);
    expect(disabledRes.headers.get('set-cookie')).toBeNull();
    expect(await disabledRes.json()).toEqual(wrongCodeBody);
  });
});
