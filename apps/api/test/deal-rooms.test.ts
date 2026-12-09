import { env } from 'cloudflare:test';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { previewOfficeDocument } from '@vision/cf/documents/office-preview';
import { csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const deps = testDeps();
const app = testApp(deps);

let admin: { cookie: string; user: { id: string; email: string } };

function req(path: string, init: RequestInit = {}, cookie?: string) {
  const writes = init.method && init.method !== 'GET' && init.method !== 'HEAD';
  const hasContentType =
    init.headers &&
    Object.keys(init.headers as Record<string, string>).some(
      (k) => k.toLowerCase() === 'content-type',
    );
  return app.request(`${ORIGIN}${path}`, {
    ...init,
    headers: {
      ...(writes ? csrfHeaders : {}),
      ...(writes && !hasContentType ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
}

beforeAll(async () => {
  await env.DB.batch(
    [
      'deal_room_concierge_logs',
      'deal_room_sync_state',
      'deal_room_dwell_events',
      'deal_room_annotations',
      'deal_room_roi_scenarios',
      'deal_room_agreements',
      'deal_room_milestones',
      'deal_rooms',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 2: Unified Digital Deal Rooms (#11-#18)', () => {
  it('creates NDA-gated Deal Room, unlocks after clickwrap acceptance, streams Rep Intro, runs MAP, Concierge, ROI CFO brief, Annotations, Dwell & Co-Browse', async () => {
    const createRes = await req(
      '/api/deal-rooms',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Northwind Freight Executive Room',
          accountName: 'Northwind Freight',
          accountDomain: 'northwind-freight.io',
          welcomeMessage:
            'Our freight invoice automation cuts manual processing from 11 minutes to 30 seconds with SOC2 Type II controls.',
          requireNda: true,
          milestones: [
            { title: 'Security & SOC2 review', ownerSide: 'buyer', ownerName: 'CISO Team', dueDate: '2026-12-18' },
            { title: 'Pilot rollout on 2 depots', ownerSide: 'joint', ownerName: 'Ops Lead', dueDate: '2026-12-28' },
          ],
        }),
      },
      admin.cookie,
    );
    expect(createRes.status).toBe(201);
    const { room, token, milestones } = (await createRes.json()) as {
      room: { id: string };
      token: string;
      milestones: Array<{ id: string }>;
    };

    // #18 Clickwrap NDA blocks anonymous room view until signed
    const lockedRes = await req(`/api/public/rooms/${token}`);
    expect(lockedRes.status).toBe(200);
    const lockedJson = (await lockedRes.json()) as { locked: boolean; reason: string };
    expect(lockedJson.locked).toBe(true);
    expect(lockedJson.reason).toBe('nda_required');

    // Accept clickwrap NDA
    const acceptRes = await req(`/api/public/rooms/${token}/nda/accept`, {
      method: 'POST',
      body: JSON.stringify({ signerEmail: 'cfo@northwind-freight.io', signerName: 'Morgan Reid' }),
    });
    expect(acceptRes.status).toBe(201);

    // #14 Upload Async Rep Video Intro Bubble
    const introBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04]);
    const introUp = await req(
      `/api/deal-rooms/${room.id}/intro?caption=Quick+30s+walkthrough`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'video/webm' },
        body: introBytes,
      },
      admin.cookie,
    );
    expect(introUp.status).toBe(201);

    // Room is now unlocked for signer and exposes intro video
    const openRes = await req(`/api/public/rooms/${token}?email=cfo@northwind-freight.io`);
    expect(openRes.status).toBe(200);
    const openJson = (await openRes.json()) as {
      locked: boolean;
      room: { hasIntroVideo: boolean; introVideoUrl: string };
      milestones: Array<{ id: string; status: string }>;
    };
    expect(openJson.locked).toBe(false);
    expect(openJson.room.hasIntroVideo).toBe(true);

    const streamRes = await req(openJson.room.introVideoUrl);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toBe('video/webm');

    // #12 Buyer updates MAP milestone status
    const patchMilestone = await req(
      `/api/public/rooms/${token}/milestones/${milestones[0]!.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'done' }) },
    );
    expect(patchMilestone.status).toBe(200);

    // #13 "Ask This Room" Scoped AI Concierge answers with citations
    const askRes = await req(`/api/public/rooms/${token}/ask`, {
      method: 'POST',
      body: JSON.stringify({
        question: 'How fast is invoice automation and what is the SOC2 review step?',
        viewerEmail: 'cfo@northwind-freight.io',
      }),
    });
    expect(askRes.status).toBe(200);
    const askJson = (await askRes.json()) as { answered: boolean; citations: unknown[] };
    expect(askJson.answered).toBe(true);
    expect(askJson.citations.length).toBeGreaterThanOrEqual(1);

    // #16 Persisted ROI Scenario + CFO Business Case download
    const roiRes = await req(`/api/public/rooms/${token}/roi`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Depot Rollout Case',
        authorEmail: 'cfo@northwind-freight.io',
        teamSize: 25,
        hourlyCostUsd: 75,
        hoursSavedPerWeekPerPerson: 3,
        annualSoftwareCostUsd: 40_000,
        implementationCostUsd: 10_000,
      }),
    });
    expect(roiRes.status).toBe(201);
    const { scenario } = (await roiRes.json()) as { scenario: { id: string } };

    const briefRes = await req(`/api/public/rooms/${token}/roi/${scenario.id}/cfo-brief`);
    expect(briefRes.status).toBe(200);
    expect(await briefRes.text()).toContain('Executive ROI Business Case — Northwind Freight');

    // #17 Annotations + Consent-Gated Dwell (refused without consent, stored with consent)
    const annRes = await req(`/api/public/rooms/${token}/annotations`, {
      method: 'POST',
      body: JSON.stringify({
        targetKind: 'milestone',
        targetId: milestones[0]!.id,
        anchorLabel: 'Step 1',
        authorName: 'Morgan Reid',
        body: 'SOC2 report approved by infosec.',
      }),
    });
    expect(annRes.status).toBe(201);

    const noConsentDwell = await req(`/api/public/rooms/${token}/dwell`, {
      method: 'POST',
      body: JSON.stringify({ documentId: 'doc_1', pageNumber: 2, dwellMs: 4500, analyticsConsent: false }),
    });
    expect(((await noConsentDwell.json()) as { stored: boolean }).stored).toBe(false);

    const consentDwell = await req(`/api/public/rooms/${token}/dwell`, {
      method: 'POST',
      body: JSON.stringify({ documentId: 'doc_1', pageNumber: 2, dwellMs: 4500, analyticsConsent: true }),
    });
    expect(consentDwell.status).toBe(201);

    // #15 Live Co-Browse Sync
    const syncPut = await req(`/api/public/rooms/${token}/sync`, {
      method: 'PUT',
      body: JSON.stringify({
        hostEmail: admin.user.email,
        activeTab: 'roi',
        videoTimeSec: 42,
        videoPlaying: true,
        activeDocPage: 3,
      }),
    });
    expect(syncPut.status).toBe(200);

    const syncGet = await req(`/api/public/rooms/${token}/sync`);
    const syncJson = (await syncGet.json()) as { sync: { activeTab: string; videoTimeSec: number } };
    expect(syncJson.sync.activeTab).toBe('roi');
    expect(syncJson.sync.videoTimeSec).toBe(42);
  });

  it('parses DOCX inline preview cleanly via ported mandoc OOXML previewer (#17)', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Executive Summary</w:t></w:r></w:p><w:p><w:r><w:t>Elephant consolidates video proof and contracts in one room.</w:t></w:r></w:p></w:body></w:document>`,
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const preview = await previewOfficeDocument(bytes, 'docx');
    expect(preview?.kind).toBe('docx');
    expect(preview?.text).toContain('Executive Summary');
    expect(preview?.text).toContain('Elephant consolidates');
  });

  it('returns 404 for an unknown public Deal Room token without leaking existence details', async () => {
    const missing = await req('/api/public/rooms/not-a-real-room-token');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: 'not_found', message: 'Deal room not found' },
    });
  });
});
