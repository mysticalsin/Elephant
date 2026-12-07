import { describe, expect, it } from 'vitest';
import {
  auditColdEmailCompliance,
  buildExecutiveBriefSummary,
  buildSandboxPreviewSpec,
  generateEventQrSvg,
  generateSignalSequence,
  matchReferenceAdvocates,
  routeSmartBooking,
  shouldAutoPauseEnrollment,
} from './index.js';

describe('Wave 5 Outbound, Viral PLG, Partners & Events (#34-#40)', () => {
  it('generates sellbird-compliant proof-triggered sequences & auto-pauses on engagement (#34)', () => {
    const steps = generateSignalSequence({
      triggerSignal: 'ABM microsite visit',
      accountName: 'Northwind Freight',
      proofHeadline: '84% faster invoice verification',
      proofUrl: 'https://elephant.example/room/nw',
    });
    expect(steps).toHaveLength(3);
    for (const s of steps) {
      const report = auditColdEmailCompliance(s.subject, s.body);
      expect(report.compliant).toBe(true);
    }

    const bad = auditColdEmailCompliance('Re: Revolutionary game-changer!', 'Act now — check https://a.co and https://b.co');
    expect(bad.compliant).toBe(false);
    expect(bad.violations.length).toBeGreaterThanOrEqual(3);

    expect(shouldAutoPauseEnrollment({ heatScore: 65, roomOpened: false }).action).toBe('paused_engaged');
    expect(shouldAutoPauseEnrollment({ heatScore: 10, roomOpened: false, repliedText: 'Please remove me' }).action).toBe('unsubscribed');
  });

  it('builds 60s sandbox spec, matches non-fatigued advocates, generates QR SVG, routes smart bookings & builds Executive Briefs (#35-#40)', () => {
    const spec = buildSandboxPreviewSpec({ companyName: 'Acme Corp', sourceUrl: 'https://acme.com' });
    expect(spec.poweredByBadge).toContain('Powered by Elephant');

    const matched = matchReferenceAdvocates(
      [
        { id: 'a1', industry: 'FinTech', quoteStatus: 'approved', maxCallsPerQuarter: 2, callsCompleted: 2 },
        { id: 'a2', industry: 'Logistics', quoteStatus: 'approved', maxCallsPerQuarter: 3, callsCompleted: 1 },
        { id: 'a3', industry: 'SaaS', quoteStatus: 'pending', maxCallsPerQuarter: 3, callsCompleted: 0 },
      ],
      'Logistics',
    );
    expect(matched.map((m) => m.id)).toEqual(['a2', 'a3']);

    const svg = generateEventQrSvg('https://elephant.example/event/kubecon');
    expect(svg).toContain('<svg');
    expect(svg).toContain('<rect');

    const routed = routeSmartBooking(
      [
        { id: 'b1', ownerName: 'Alex', ownerEmail: 'a@m.com', bookingUrl: 'https://cal.com/alex', segmentRulesJson: { industry: 'logistics' }, roundRobinWeight: 1, bookingsCount: 5 },
        { id: 'b2', ownerName: 'Sam', ownerEmail: 's@m.com', bookingUrl: 'https://cal.com/sam', segmentRulesJson: { industry: 'fintech' }, roundRobinWeight: 2, bookingsCount: 1 },
      ],
      { industry: 'logistics' },
    );
    expect(routed?.id).toBe('b1');

    const brief = buildExecutiveBriefSummary({
      accountName: 'Northwind Freight',
      championName: 'Alex Ops',
      bossTitle: 'CFO',
      roiAnnualSavingsUsd: 420_000,
      paybackMonths: 2.1,
      milestonesDone: 2,
      milestonesTotal: 4,
      ndaSigned: true,
    });
    expect(brief.roiSummary).toContain('$420,000');
    expect(brief.securitySummary).toContain('Clickwrap NDA signed');
  });
});
