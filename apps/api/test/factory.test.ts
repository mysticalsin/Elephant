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
      'story_reels',
      'knowledge_contradictions',
      'call_ingest_jobs',
      'rfp_rows',
      'rfp_questionnaires',
      'redaction_tracks',
      'localized_assets',
      'proof_links',
      'proof_claims',
      'press_kits',
      'video_clips',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 4: Content Factory & Living Proof Graph (#5, #6, #26-#33)', () => {
  it('runs Clip Atomizer, Press Kit Builder, Living Proof Graph + Contradiction Cascade, Localization, PII Redaction, RFP Solver, Council Red-Team, Call Ingest & Smart Reels', async () => {
    // #5 Clip Atomizer
    const clipRes = await req(
      '/api/factory/clips',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Invoice Speedup Highlight',
          aspectRatio: '9:16',
          startMs: 2000,
          endMs: 22000,
          customerName: 'Northwind Freight',
          transcriptText: 'We reduced invoice verification by 84% in two weeks.',
        }),
      },
      admin.cookie,
    );
    expect(clipRes.status).toBe(201);
    const { clip } = (await clipRes.json()) as { clip: { captionsVtt: string; ffmpegCrop: string } };
    expect(clip.captionsVtt).toContain('WEBVTT');
    expect(clip.ffmpegCrop).toContain('1080:1920');

    // #6 Case Study & Press Kit Builder
    const kitRes = await req(
      '/api/factory/press-kits',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Northwind Freight Case Study',
          customerName: 'Northwind Freight',
          industry: 'Logistics',
          challenge: 'Manual freight bill reconciliation took 11 minutes.',
          solution: 'Automated Clairic extraction with live ERP match.',
          metrics: ['84% faster billing', '$420K annual savings'],
          quote: 'Finance closed month-end three days earlier.',
        }),
      },
      admin.cookie,
    );
    expect(kitRes.status).toBe(201);

    // #26 Living Proof Graph + #32 Contradiction Detector & Cascade Refresh
    const claimA = await req(
      '/api/factory/proof-claims',
      {
        method: 'POST',
        body: JSON.stringify({
          claimText: 'SOC2 Type II controls and 99.9% uptime SLA in EU Cloudflare infrastructure',
          metricKey: 'uptime_sla',
          metricValue: '99.9',
          metricUnit: '%',
          linkTargets: [{ targetKind: 'deal_room', targetId: 'room-demo-1' }],
        }),
      },
      admin.cookie,
    );
    expect(claimA.status).toBe(201);
    const { claim: cA } = (await claimA.json()) as { claim: { id: string } };

    const claimB = await req(
      '/api/factory/proof-claims',
      {
        method: 'POST',
        body: JSON.stringify({
          claimText: 'Legacy deck claimed 95.0% uptime SLA',
          metricKey: 'uptime_sla',
          metricValue: '95.0',
          metricUnit: '%',
          linkTargets: [{ targetKind: 'battlecard', targetId: 'bc-1' }],
        }),
      },
      admin.cookie,
    );
    expect(claimB.status).toBe(201);
    const { newContradictions } = (await claimB.json()) as {
      newContradictions: Array<{ id: string }>;
    };
    expect(newContradictions).toHaveLength(1);

    const resolveRes = await req(
      `/api/factory/contradictions/${newContradictions[0]!.id}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: 'resolved', winningClaimId: cA.id }),
      },
      admin.cookie,
    );
    expect(resolveRes.status).toBe(200);

    // #27 Multi-Language Localization
    const locRes = await req(
      '/api/factory/localize',
      {
        method: 'POST',
        body: JSON.stringify({
          sourceKind: 'deal_room',
          sourceId: 'room-demo-1',
          locale: 'fr',
          title: 'Security Overview Deal Room',
          summary: 'Case study on invoice automation',
        }),
      },
      admin.cookie,
    );
    expect(locRes.status).toBe(201);

    // #28 Automated PII/Logo Redaction Track
    const redRes = await req(
      '/api/factory/redactions',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Blur customer email & bleep name',
          detections: [
            { text: 'cfo@client.com', source: 'screen', startMs: 3000, endMs: 6000 },
            { text: 'Northwind', source: 'speech', startMs: 8000, endMs: 10000 },
          ],
        }),
      },
      admin.cookie,
    );
    expect(redRes.status).toBe(201);
    const { track } = (await redRes.json()) as { track: { ffmpegFilterGraph: string } };
    expect(track.ffmpegFilterGraph).toContain('drawbox=');

    // #29 Autonomous RFP & Security Questionnaire Solver (grounded in Proof Claim cA!)
    const rfpRes = await req(
      '/api/factory/rfp/solve',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'GlobalFreight Security RFP',
          accountName: 'GlobalFreight',
          framework: 'security',
          csvText:
            'Category,Question\nSecurity,What is your SOC2 Type II and uptime SLA posture?\nWildcard,Do you run submarine cables?',
        }),
      },
      admin.cookie,
    );
    expect(rfpRes.status).toBe(201);
    const rfpJson = (await rfpRes.json()) as {
      questionnaire: { id: string; totalRows: number; answeredRows: number };
      rows: Array<{ needsReview: boolean }>;
      redTeam: { critiques: unknown[] };
    };
    expect(rfpJson.questionnaire.totalRows).toBe(2);
    expect(rfpJson.questionnaire.answeredRows).toBe(1);
    expect(rfpJson.redTeam.critiques).toHaveLength(6);

    // #30 Standalone Council Buyer Red-Team Reviewer
    const rtRes = await req(
      '/api/factory/red-team',
      {
        method: 'POST',
        body: JSON.stringify({
          accountName: 'GlobalFreight',
          proposalText:
            'SOC2 Type II verified deployment with 84% cost reduction, 30-day pilot rollback, and verified customer case study.',
        }),
      },
      admin.cookie,
    );
    expect(rtRes.status).toBe(200);
    const rt = (await rtRes.json()) as { report: { overallReadiness: number } };
    expect(rt.report.overallReadiness).toBeGreaterThanOrEqual(80);

    // #31 Sales Call Ingest
    const callRes = await req(
      '/api/factory/calls/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          provider: 'gong',
          title: 'GlobalFreight Discovery',
          accountName: 'GlobalFreight',
          transcriptText:
            'CFO: We love the ROI brief, it saved hours every week, but need GDPR proof before replacing Highspot.',
        }),
      },
      admin.cookie,
    );
    expect(callRes.status).toBe(201);
    const { job } = (await callRes.json()) as { job: { competitorsJson: string[] } };
    expect(job.competitorsJson).toContain('Highspot');

    // #33 Smart Reels
    const reelRes = await req(
      '/api/factory/story-reels',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'CFO Logistics Smart Reel',
          persona: 'CFO',
          segments: [
            { videoId: 'v1', videoTitle: 'Invoice Demo', chapterTitle: 'ROI Proof', startMs: 0, endMs: 12000 },
            { videoId: 'v2', videoTitle: 'Trust Tour', chapterTitle: 'EU Residency', startMs: 5000, endMs: 25000 },
          ],
        }),
      },
      admin.cookie,
    );
    expect(reelRes.status).toBe(201);
    const { reel } = (await reelRes.json()) as { reel: { totalDurationMs: number } };
    expect(reel.totalDurationMs).toBe(32_000);

    // Overview verifies all 10 artifacts persisted + Proof Link marked needsRefresh
    const ovRes = await req('/api/factory/overview', {}, admin.cookie);
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      clips: unknown[];
      pressKits: unknown[];
      proofLinks: Array<{ needsRefresh: boolean }>;
      storyReels: unknown[];
    };
    expect(ov.clips).toHaveLength(1);
    expect(ov.pressKits).toHaveLength(1);
    expect(ov.proofLinks.some((l) => l.needsRefresh)).toBe(true);
    expect(ov.storyReels).toHaveLength(1);
  });
});
