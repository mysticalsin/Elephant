import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const deps = testDeps();
const app = testApp(deps);

let admin: { cookie: string; user: { id: string; email: string } };
let member: { cookie: string; user: { id: string; email: string } };

function req(path: string, init: RequestInit = {}, cookie?: string) {
  const writes = init.method && init.method !== 'GET' && init.method !== 'HEAD';
  return app.request(`${ORIGIN}${path}`, {
    ...init,
    headers: {
      ...(writes ? { ...csrfHeaders, 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
}

beforeAll(async () => {
  await env.DB.batch(
    [
      'gtm_battlecards',
      'gtm_widgets',
      'gtm_lead_captures',
      'gtm_lead_magnets',
      'gtm_experiment_variants',
      'gtm_experiments',
      'gtm_abm_accounts',
      'gtm_abm_batches',
      'gtm_campaign_events',
      'gtm_campaigns',
      'personalized_landing_videos',
      'personalized_landings',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
  member = await signedIn(deps, 'member');
});

describe('Elephant Wave 1: Deep Marketing & GTM Engine', () => {
  it('enforces auth & bid/admin permissions on /api/gtm/*', async () => {
    const anon = await req('/api/gtm/campaigns');
    expect(anon.status).toBe(401);

    const forbidden = await req('/api/gtm/campaigns', {}, member.cookie);
    expect(forbidden.status).toBe(403);

    const ok = await req('/api/gtm/playbooks', {}, admin.cookie);
    expect(ok.status).toBe(200);
    const data = (await ok.json()) as { objections: unknown[]; signals: unknown[] };
    expect(data.objections.length).toBeGreaterThanOrEqual(4);
    expect(data.signals.length).toBeGreaterThanOrEqual(5);
  });

  it('creates campaigns, resolves vanity /go/:code short links, and tracks funnel events (#8)', async () => {
    const created = await req(
      '/api/gtm/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Q4 Freight Blitz',
          channel: 'abm',
          shortCode: 'q4-freight',
          targetUrl: '/solutions',
          utmSource: 'linkedin',
          utmMedium: 'paid-social',
          goalConversions: 40,
        }),
      },
      admin.cookie,
    );
    expect(created.status).toBe(201);
    const { campaign } = (await created.json()) as {
      campaign: { id: string; shortCode: string; shortUrl: string };
    };
    expect(campaign.shortCode).toBe('q4-freight');

    // Public short-link redirect logs click & appends UTMs
    const redirect = await req('/go/q4-freight?domain=acme-freight.com');
    expect(redirect.status).toBe(302);
    const loc = redirect.headers.get('location') ?? '';
    expect(loc).toContain('/solutions');
    expect(loc).toContain('utm_source=linkedin');
    expect(loc).toContain('utm_medium=paid-social');

    // Funnel shows the logged click
    const funnelRes = await req(`/api/gtm/campaigns/${campaign.id}/funnel`, {}, admin.cookie);
    expect(funnelRes.status).toBe(200);
    const funnelData = (await funnelRes.json()) as { funnel: { click: number } };
    expect(funnelData.funnel.click).toBe(1);
  });

  it('batch-generates personalized ABM microsites from CSV and resolves live firmographics (#1, #2)', async () => {
    const csv = [
      'company,domain,industry,persona,pain_point',
      'Northwind Freight,northwind-freight.io,Logistics,VP Operations,Invoice turnaround latency',
      'Solstice Bank,solstice-bank.com,Financial Services,CISO,Vendor security review speed',
    ].join('\n');

    const res = await req(
      '/api/gtm/abm/batches',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Enterprise Wave 1',
          customer: 'mantu',
          csv,
        }),
      },
      admin.cookie,
    );
    expect(res.status).toBe(201);
    const payload = (await res.json()) as {
      batch: { id: string; totalAccounts: number };
      accounts: Array<{ companyName: string; domain: string; landingSlug: string }>;
    };
    expect(payload.batch.totalAccounts).toBe(2);
    expect(payload.accounts).toHaveLength(2);

    // Dynamic firmographic edge personalizer matches the created ABM account by domain!
    const pers = await req('/api/public/gtm/personalize?domain=northwind-freight.io');
    expect(pers.status).toBe(200);
    const { context } = (await pers.json()) as {
      context: { matched: boolean; companyName: string; recommendedLandingSlug: string };
    };
    expect(context.matched).toBe(true);
    expect(context.companyName).toBe('Northwind Freight');
    expect(context.recommendedLandingSlug).toBe(payload.accounts[0]?.landingSlug);
  });

  it('runs UCB1 multi-armed bandit experiment assignment, conversion tracking & winner promotion (#7)', async () => {
    const createRes = await req(
      '/api/gtm/experiments',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Hero Proof Test',
          allocationMode: 'bandit_ucb1',
          variants: [
            { variantKey: 'control', label: 'Standard Hero', config: { headline: 'Standard' } },
            { variantKey: 'proof', label: 'Metric First', config: { headline: '90% Faster' } },
          ],
        }),
      },
      admin.cookie,
    );
    expect(createRes.status).toBe(201);
    const { experiment } = (await createRes.json()) as {
      experiment: { id: string; slug: string; variants: Array<{ id: string; variantKey: string }> };
    };

    const assign1 = await req(`/api/public/gtm/experiments/${experiment.slug}/assign?seed=u1`);
    expect(assign1.status).toBe(200);
    const a1 = (await assign1.json()) as { variant: { id: string } };

    const assign2 = await req(`/api/public/gtm/experiments/${experiment.slug}/assign?seed=u2`);
    expect(assign2.status).toBe(200);
    const a2 = (await assign2.json()) as { variant: { id: string } };
    expect(a2.variant.id).not.toBe(a1.variant.id); // UCB1 explores unseen arm

    const conv = await req(`/api/public/gtm/experiments/${experiment.slug}/convert`, {
      method: 'POST',
      body: JSON.stringify({ variantId: a2.variant.id }),
    });
    expect(conv.status).toBe(200);

    const promote = await req(
      `/api/gtm/experiments/${experiment.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed', winnerVariantId: a2.variant.id }),
      },
      admin.cookie,
    );
    expect(promote.status).toBe(200);
  });

  it('enforces corporate email OTP gate on Lead Magnets and captures verified leads (#4)', async () => {
    const createRes = await req(
      '/api/gtm/lead-magnets',
      {
        method: 'POST',
        body: JSON.stringify({
          title: '2026 Freight Automation Playbook',
          headline: 'Cut Freight Invoice Cycles by 90% in 30 Days',
          description: 'Includes benchmark PDF and interactive template.',
          requireCorporateEmail: true,
        }),
      },
      admin.cookie,
    );
    expect(createRes.status).toBe(201);
    const { leadMagnet } = (await createRes.json()) as {
      leadMagnet: { id: string; slug: string };
    };

    // Free webmail blocked when requireCorporateEmail=true
    const blocked = await req(`/api/public/gtm/lead-magnets/${leadMagnet.slug}/request-otp`, {
      method: 'POST',
      body: JSON.stringify({ email: 'buyer@gmail.com' }),
    });
    expect(blocked.status).toBe(400);

    // Corporate email receives 6-digit OTP
    const sent = await req(`/api/public/gtm/lead-magnets/${leadMagnet.slug}/request-otp`, {
      method: 'POST',
      body: JSON.stringify({ email: 'claire@acme-freight.com', utmSource: 'linkedin' }),
    });
    expect(sent.status).toBe(200);

    const outboxRows = (
      await env.DB.prepare(
        'SELECT to_email, text FROM dev_outbox WHERE to_email = ? ORDER BY rowid DESC LIMIT 1',
      )
        .bind('claire@acme-freight.com')
        .all<{ to_email: string; text: string }>()
    ).results;
    const codeMatch = outboxRows[0]?.text.match(/\b(\d{6})\b/);
    expect(codeMatch).toBeTruthy();

    const verified = await req(`/api/public/gtm/lead-magnets/${leadMagnet.slug}/verify`, {
      method: 'POST',
      body: JSON.stringify({ email: 'claire@acme-freight.com', code: codeMatch![1] }),
    });
    expect(verified.status).toBe(200);
    const unlocked = (await verified.json()) as { unlocked: boolean; company: string };
    expect(unlocked.unlocked).toBe(true);
    expect(unlocked.company).toBe('Acme Freight');

    const leadsRes = await req(`/api/gtm/lead-magnets/${leadMagnet.id}/leads`, {}, admin.cookie);
    expect(leadsRes.status).toBe(200);
    const { leads } = (await leadsRes.json()) as { leads: Array<{ email: string; verifiedAt: number }> };
    expect(leads).toHaveLength(1);
    expect(leads[0]?.email).toBe('claire@acme-freight.com');
    expect(leads[0]?.verifiedAt).toBeGreaterThan(0);
  });

  it('does not send OTP mail for unknown lead magnets and uses the same invalid-code wording', async () => {
    const before = (
      await env.DB.prepare('SELECT COUNT(*) AS n FROM dev_outbox').first<{ n: number }>()
    )?.n;

    const missing = await req('/api/public/gtm/lead-magnets/no-such-magnet/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email: 'buyer@acme-freight.com' }),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'not_found' } });

    const after = (
      await env.DB.prepare('SELECT COUNT(*) AS n FROM dev_outbox').first<{ n: number }>()
    )?.n;
    expect(after).toBe(before);

    const createRes = await req(
      '/api/gtm/lead-magnets',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'SOC2 Evidence Pack',
          headline: 'Unlock the verified control pack',
          requireCorporateEmail: true,
        }),
      },
      admin.cookie,
    );
    expect(createRes.status).toBe(201);
    const { leadMagnet } = (await createRes.json()) as { leadMagnet: { slug: string } };

    const invalidEmail = await req(`/api/public/gtm/lead-magnets/${leadMagnet.slug}/request-otp`, {
      method: 'POST',
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    expect(invalidEmail.status).toBe(400);

    const wrong = await req(`/api/public/gtm/lead-magnets/${leadMagnet.slug}/verify`, {
      method: 'POST',
      body: JSON.stringify({ email: 'ciso@acme-freight.com', code: '000000' }),
    });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({
      error: { code: 'validation', message: 'Invalid or expired code' },
    });
  });

  it('creates embeddable proof widgets, public battlecards, and SEO solutions list (#3, #9, #10)', async () => {
    const widgetRes = await req(
      '/api/gtm/widgets',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Homepage Carousel', kind: 'proof_carousel', theme: 'dark' }),
      },
      admin.cookie,
    );
    expect(widgetRes.status).toBe(201);
    const { widget } = (await widgetRes.json()) as { widget: { id: string; embedSnippet: string } };
    expect(widget.embedSnippet).toContain(widget.id);

    const scriptRes = await req(`/api/public/gtm/widgets/${widget.id}/embed.js`);
    expect(scriptRes.status).toBe(200);
    expect(await scriptRes.text()).toContain(`/embed/${widget.id}`);

    const cardRes = await req(
      '/api/gtm/battlecards',
      {
        method: 'POST',
        body: JSON.stringify({
          competitorName: 'LegacyVault',
          title: 'Elephant vs LegacyVault',
          summary: 'Privacy-first edge delivery vs legacy slow portals.',
          visibility: 'public',
          differentiators: [
            {
              dimension: 'Analytics Privacy',
              ours: 'Consent-first before storing watch events',
              theirs: 'Tracks silently by default',
            },
          ],
          objections: [
            {
              objection: 'We already have LegacyVault',
              response: 'Teams switched to Elephant in 48h and doubled buyer completion rates.',
            },
          ],
        }),
      },
      admin.cookie,
    );
    expect(cardRes.status).toBe(201);
    const { battlecard } = (await cardRes.json()) as { battlecard: { slug: string } };

    const pubCard = await req(`/api/public/gtm/battlecards/${battlecard.slug}`);
    expect(pubCard.status).toBe(200);
    const pubJson = (await pubCard.json()) as { battlecard: { competitorName: string; views: number } };
    expect(pubJson.battlecard.competitorName).toBe('LegacyVault');
    expect(pubJson.battlecard.views).toBe(1);

    const solutionsRes = await req('/api/public/gtm/solutions');
    expect(solutionsRes.status).toBe(200);
  });
});
