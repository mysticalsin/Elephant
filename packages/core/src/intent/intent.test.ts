import { describe, expect, it } from 'vitest';
import { RequestAccessRenewalBody } from '../schemas/intent.js';
import {
  buildBuyingCommitteeGraph,
  buildCrmOutboundPatch,
  buildDropOffHeatmap,
  buildSlackAlertPayload,
  buildTeamsAlertPayload,
  computeContentAttribution,
  inferPersonaFromEmail,
  scoreDealHeat,
  shouldAutoCreateDealRoom,
} from './index.js';

describe('Wave 3 Intent & RevOps engines (#19-#25)', () => {
  it('infers stakeholder personas and builds a Buying Committee graph with Deal Heat (#19, #20)', () => {
    expect(inferPersonaFromEmail('cfo@acme.com')).toBe('Finance & Procurement');
    expect(inferPersonaFromEmail('ciso@acme.com')).toBe('Security & Legal');
    expect(inferPersonaFromEmail('vp.ops@acme.com')).toBe('Executive');
    expect(inferPersonaFromEmail('alex@acme.com')).toBe('Champion');

    const now = Date.UTC(2026, 5, 10);
    const graph = buildBuyingCommitteeGraph(
      'acme.com',
      'Acme Logistics',
      [
        { email: 'alex@acme.com', domain: 'acme.com', source: 'screening', firstSeenAt: now - 3 * 86400_000, lastSeenAt: now - 86400_000, interactions: 4 },
        { email: 'cfo@acme.com', domain: 'acme.com', source: 'deal_room_nda', forwarded: true, firstSeenAt: now - 2 * 86400_000, lastSeenAt: now - 3600_000, interactions: 2 },
        { email: 'security@acme.com', domain: 'acme.com', source: 'document', forwarded: true, firstSeenAt: now - 86400_000, lastSeenAt: now, interactions: 1 },
      ],
      {
        ndaSignedCount: 1,
        roiScenariosCount: 2,
        milestonesDone: 3,
        milestonesTotal: 4,
        conciergeQuestions: 2,
        documentDownloads: 1,
      },
      now,
    );

    expect(graph.members).toHaveLength(3);
    expect(graph.championEmail).toBe('alex@acme.com');
    expect(graph.forwardedCount).toBe(2);
    expect(graph.personasCovered).toContain('Finance & Procurement');
    expect(graph.personasCovered).toContain('Security & Legal');
    expect(graph.heat.score).toBeGreaterThanOrEqual(78);
    expect(graph.heat.tier).toBe('closing');
  });

  it('applies recency decay for cooling deals', () => {
    const cold = scoreDealHeat({
      stakeholderCount: 1,
      forwardedCount: 0,
      personaDiversity: 1,
      ndaSignedCount: 0,
      roiScenariosCount: 0,
      milestonesDone: 0,
      milestonesTotal: 4,
      conciergeQuestions: 0,
      documentDownloads: 0,
      recentActivityDaysAgo: 30,
    });
    expect(cold.tier).toBe('cold');
    expect(cold.score).toBeLessThan(25);
  });

  it('builds Slack Block Kit & Microsoft Teams Adaptive Card alert payloads (#21)', () => {
    const slack = buildSlackAlertPayload({
      accountName: 'Acme Logistics',
      accountDomain: 'acme.com',
      signalKind: 'buying_committee_spike',
      summary: '3 stakeholders active, CFO opened ROI sheet',
      heatScore: 86,
      recommendedAction: 'Send executive quote',
      roomUrl: 'https://elephant.example/room/abc',
    });
    expect(String(slack.text)).toContain('86/100');
    expect(Array.isArray(slack.blocks)).toBe(true);

    const teams = buildTeamsAlertPayload({
      accountName: 'Acme Logistics',
      accountDomain: 'acme.com',
      signalKind: 'nda_signed',
      summary: 'NDA signed by cfo@acme.com',
      heatScore: 80,
      recommendedAction: 'Share pricing',
    });
    expect(teams.type).toBe('message');
  });

  it('computes CRM auto-room triggers & outbound field patches (#22)', () => {
    expect(shouldAutoCreateDealRoom('proposal', ['Discovery', 'Proposal'])).toBe(true);
    expect(shouldAutoCreateDealRoom('Closed Lost', ['Discovery', 'Proposal'])).toBe(false);

    const patch = buildCrmOutboundPatch({
      provider: 'salesforce',
      fieldMappings: {},
      heatScore: 91,
      dealRoomUrl: 'https://elephant.example/room/r1',
      committeeCount: 4,
      championEmail: 'alex@acme.com',
    });
    expect(patch.Elephant_Deal_Heat__c).toBe(91);
    expect(patch.Elephant_Stakeholders__c).toBe(4);
  });

  it('folds CRM stage names, skips empty stage lists, and honors custom field mappings (#22)', () => {
    expect(shouldAutoCreateDealRoom('  PROPOSAL  ', ['Discovery', 'Proposal'])).toBe(true);
    expect(shouldAutoCreateDealRoom('proposal', ['  Proposal  '])).toBe(true);
    expect(shouldAutoCreateDealRoom('Proposal', [])).toBe(false);
    expect(shouldAutoCreateDealRoom('', ['Proposal'])).toBe(false);

    const patch = buildCrmOutboundPatch({
      provider: 'hubspot',
      fieldMappings: { dealHeat: 'custom_heat', championEmail: 'owner_email' },
      heatScore: 70,
      dealRoomUrl: null,
      committeeCount: 2,
      championEmail: null,
    });
    expect(patch.custom_heat).toBe(70);
    expect(patch.owner_email).toBeNull();
    expect(patch.elephant_deal_heat).toBeUndefined();
    expect(patch.elephant_committee_count).toBe(2);
  });

  it('case-folds committee emails, skips blanks, and marks idle members cooling/dark (#19)', () => {
    expect(inferPersonaFromEmail('CISO@acme.com')).toBe('Security & Legal');
    expect(inferPersonaFromEmail('controller@acme.com')).toBe('Finance & Procurement');
    expect(inferPersonaFromEmail('dpo@acme.com')).toBe('Security & Legal');

    const now = Date.UTC(2026, 5, 10);
    const graph = buildBuyingCommitteeGraph(
      'acme.com',
      'Acme',
      [
        { email: '  Alex@Acme.com ', domain: 'acme.com', source: 'screening', firstSeenAt: now - 3 * 86400_000, lastSeenAt: now - 2 * 86400_000, interactions: 2 },
        { email: 'ALEX@acme.com', domain: 'acme.com', source: 'document', forwarded: true, firstSeenAt: now - 86400_000, lastSeenAt: now, interactions: 3 },
        { email: '   ', domain: 'acme.com', source: 'annotation', firstSeenAt: now, lastSeenAt: now, interactions: 9 },
        { email: 'cfo@acme.com', domain: 'acme.com', source: 'deal_room_nda', firstSeenAt: now - 20 * 86400_000, lastSeenAt: now - 10 * 86400_000, interactions: 1 },
        { email: 'ops@acme.com', domain: 'acme.com', source: 'document', firstSeenAt: now - 40 * 86400_000, lastSeenAt: now - 30 * 86400_000, interactions: 1 },
      ],
      { ndaSignedCount: 0, roiScenariosCount: 0, milestonesDone: 0, milestonesTotal: 0, conciergeQuestions: 0, documentDownloads: 0 },
      now,
    );

    expect(graph.members).toHaveLength(3);
    const alex = graph.members.find((m) => m.email === 'alex@acme.com');
    expect(alex?.interactions).toBe(5);
    expect(alex?.forwarded).toBe(true);
    expect(alex?.status).toBe('active');
    expect(graph.members.find((m) => m.email === 'cfo@acme.com')?.status).toBe('cooling');
    expect(graph.members.find((m) => m.email === 'ops@acme.com')?.status).toBe('dark');
    expect(graph.championEmail).toBe('alex@acme.com');
  });

  it('does not apply recency decay at exactly 14 days of silence (#20)', () => {
    const base = {
      stakeholderCount: 1,
      forwardedCount: 0,
      personaDiversity: 1,
      ndaSignedCount: 0,
      roiScenariosCount: 0,
      milestonesDone: 0,
      milestonesTotal: 0,
      conciergeQuestions: 0,
      documentDownloads: 0,
    };
    const atBoundary = scoreDealHeat({ ...base, recentActivityDaysAgo: 14 });
    expect(atBoundary.drivers.some((d) => d.startsWith('Cooling:'))).toBe(false);

    const cooling = scoreDealHeat({ ...base, recentActivityDaysAgo: 15 });
    expect(cooling.score).toBeLessThan(atBoundary.score);
    expect(cooling.drivers.some((d) => d.includes('15 days'))).toBe(true);
  });

  it('returns a cold empty committee when every signal is blank (#19)', () => {
    const empty = buildBuyingCommitteeGraph(
      'acme.com',
      'Acme',
      [{ email: '', domain: 'acme.com', source: 'screening', firstSeenAt: 1, lastSeenAt: 1, interactions: 4 }],
      { ndaSignedCount: 0, roiScenariosCount: 0, milestonesDone: 0, milestonesTotal: 4, conciergeQuestions: 0, documentDownloads: 0 },
      Date.UTC(2026, 5, 10),
    );
    expect(empty.members).toHaveLength(0);
    expect(empty.championEmail).toBeNull();
    expect(empty.heat.tier).toBe('cold');
  });

  it('computes content-to-revenue attribution & drop-off heatmaps (#23, #24)', () => {
    const rows = computeContentAttribution([
      { id: 'd1', status: 'won', amountUsd: 200_000, cycleDays: 25, assetIds: ['v1', 'doc1'] },
      { id: 'd2', status: 'won', amountUsd: 150_000, cycleDays: 35, assetIds: ['v1'] },
      { id: 'd3', status: 'lost', amountUsd: 100_000, cycleDays: 60, assetIds: ['v2'] },
    ]);
    expect(rows[0]?.assetId).toBe('v1');
    expect(rows[0]?.wonRevenueUsd).toBe(350_000);
    expect(rows[0]?.winRatePct).toBe(100);
    expect(rows[0]?.winRateLiftPct).toBeGreaterThan(0);

    const heatmap = buildDropOffHeatmap([
      { bucketIndex: 1, label: 'Slide 1', views: 20, replays: 0, questionsAsked: 0, avgDwellMs: 5000 },
      { bucketIndex: 2, label: 'Pricing Slide', views: 15, replays: 4, questionsAsked: 2, avgDwellMs: 28_000 },
    ]);
    expect(heatmap[0]?.retentionPct).toBe(100);
    expect(heatmap[1]?.retentionPct).toBe(75);
    expect(heatmap[1]?.isHotspot).toBe(true);
  });

  it('dedupes attribution assets and ignores open-only deals in win-rate lift (#23)', () => {
    const rows = computeContentAttribution([
      { id: 'd1', status: 'won', amountUsd: 100_000, cycleDays: 20, assetIds: ['v1', 'v1'] },
      { id: 'd2', status: 'open', amountUsd: 80_000, cycleDays: 10, assetIds: ['v1'] },
      { id: 'd3', status: 'lost', amountUsd: 50_000, cycleDays: 40, assetIds: ['v2'] },
    ]);
    const v1 = rows.find((r) => r.assetId === 'v1');
    expect(v1?.dealsTouched).toBe(2);
    expect(v1?.wonDeals).toBe(1);
    expect(v1?.openDeals).toBe(1);
    expect(v1?.wonRevenueUsd).toBe(100_000);
    expect(v1?.winRatePct).toBe(100);
  });

  it('rejects public access-renewal requests without a valid email (#25)', () => {
    expect(
      RequestAccessRenewalBody.safeParse({
        targetKind: 'deal_room',
        targetId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
        requesterEmail: 'not-an-email',
      }).success,
    ).toBe(false);
    expect(
      RequestAccessRenewalBody.safeParse({
        targetKind: 'deal_room',
        targetId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
        requesterEmail: 'cfo@acme.com',
      }).success,
    ).toBe(true);
  });
});
