import { describe, expect, it } from 'vitest';
import {
  answerRoomQuestion,
  buildCfoBusinessCaseMarkdown,
  computeRoiScenario,
  DEFAULT_NDA_BODY,
  DEFAULT_NDA_TITLE,
  formatNdaVersion,
} from './index.js';

describe('Wave 2 Deal Rooms pure domain logic (#13, #16, #18)', () => {
  it('computes accurate ROI, payback months, and CFO Business Case markdown (#16)', () => {
    const inputs = {
      teamSize: 20,
      hourlyCostUsd: 80,
      hoursSavedPerWeekPerPerson: 3,
      annualSoftwareCostUsd: 48_000,
      implementationCostUsd: 12_000,
      adoptionRatePct: 80,
    };
    const out = computeRoiScenario(inputs);
    expect(out.weeklyHoursReclaimed).toBe(48);
    expect(out.annualGrossSavingsUsd).toBe(184_320);
    expect(out.firstYearNetValueUsd).toBe(124_320);
    expect(out.paybackMonths).toBeLessThan(5);
    expect(out.threeYearRoiPct).toBeGreaterThan(200);

    const md = buildCfoBusinessCaseMarkdown({
      accountName: 'Northwind Freight',
      roomTitle: 'Northwind Executive Evaluation',
      scenarioName: 'Conservative Rollout',
      inputs,
      outputs: out,
      proofCitations: [
        { title: 'Northwind Invoice Story', detail: 'Cut invoice latency from 11m to 30s' },
      ],
    });
    expect(md).toContain('# Executive ROI Business Case — Northwind Freight');
    expect(md).toContain('Northwind Invoice Story');
  });

  it('answers buyer questions strictly from scoped room artifacts with citations (#13)', () => {
    const sources = [
      {
        kind: 'video_transcript' as const,
        id: 'v1',
        title: 'Security Architecture Walkthrough',
        locator: '02:15',
        text: 'All video grants expire after 300 seconds and analytics stay consent-gated under GDPR.',
      },
      {
        kind: 'milestone' as const,
        id: 'm1',
        title: 'SOC2 Security Sign-Off',
        locator: 'MAP Step 2',
        text: 'Owner: CISO team · Target: Dec 18 · Status: in_progress',
      },
    ];

    const hit = answerRoomQuestion('How does GDPR consent and 300 second security work?', sources);
    expect(hit.answered).toBe(true);
    expect(hit.citations[0]?.locator).toBe('02:15');
    expect(hit.answer).toContain('300 seconds');

    const miss = answerRoomQuestion('What is the Mars launch schedule?', sources);
    expect(miss.answered).toBe(false);
    expect(miss.citations).toEqual([]);
  });

  it('ships default clickwrap NDA title and legal terms (#18)', () => {
    expect(DEFAULT_NDA_TITLE).toContain('Confidentiality');
    expect(DEFAULT_NDA_BODY).toContain('consent-gated');
  });

  it('normalizes blank NDA versions to v1.0 so clickwrap acceptances stay keyed', () => {
    expect(formatNdaVersion(undefined)).toBe('v1.0');
    expect(formatNdaVersion('')).toBe('v1.0');
    expect(formatNdaVersion('   ')).toBe('v1.0');
    expect(formatNdaVersion(' v2.1 ')).toBe('v2.1');
  });
});
