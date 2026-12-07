import { describe, expect, it } from 'vitest';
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
});
