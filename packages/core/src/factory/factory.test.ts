import { describe, expect, it } from 'vitest';
import {
  atomizeVideoClip,
  buildCaseStudyPressKit,
  buildLocalizedAsset,
  buildRedactionTrack,
  buildSmartReel,
  detectClaimContradictions,
  ingestSalesCallTranscript,
  parseRfpCsv,
  runBuyerRedTeamReview,
  solveRfpQuestions,
} from './index.js';

describe('Wave 4 Content Factory & Living Proof Graph (#5, #6, #26-#33)', () => {
  it('atomizes video clips into 9:16 FFmpeg crop, WebVTT/SRT captions & LinkedIn post (#5)', () => {
    const clip = atomizeVideoClip({
      title: 'Freight Invoice Automation',
      aspectRatio: '9:16',
      startMs: 5000,
      endMs: 25000,
      customerName: 'Northwind Freight',
      transcript: [
        { startMs: 5000, endMs: 14000, text: 'We cut invoice review time by 84% across 14 depots.' },
        { startMs: 14000, endMs: 24000, text: 'Finance closed month-end three days earlier.' },
      ],
    });
    expect(clip.ffmpegCrop).toContain('1080:1920');
    expect(clip.captionsVtt).toContain('WEBVTT');
    expect(clip.captionsSrt).toContain('00:00:00,000');
    expect(clip.hookFormula).toContain('Number-Led');
    expect(clip.linkedinPost).toContain('84%');
  });

  it('builds Case Study Press Kit & Smart Reels (#6, #33)', () => {
    const kit = buildCaseStudyPressKit({
      title: 'Zero-Touch Logistics Billing',
      customerName: 'Northwind Freight',
      industry: 'Logistics',
      challenge: 'Manual invoice verification took 11 minutes per shipment.',
      solution: 'Automated Clairic extraction with ERP reconciliation.',
      metrics: ['84% faster invoice verification', '$420K annual savings'],
      quote: 'Our controllers now focus on exceptions instead of re-keying PDFs.',
    });
    expect(kit.carouselSlides).toHaveLength(5);
    expect(kit.coldEmails).toHaveLength(3);
    expect(kit.briefMarkdown).toContain('Northwind Freight');

    const reel = buildSmartReel([
      { videoId: 'v1', videoTitle: 'Demo', chapterTitle: 'ROI Intro', startMs: 0, endMs: 15_000 },
      { videoId: 'v2', videoTitle: 'Security', chapterTitle: 'SOC2 Controls', startMs: 10_000, endMs: 35_000 },
    ]);
    expect(reel.totalDurationMs).toBe(40_000);
    expect(reel.cueSheetVtt).toContain('SOC2 Controls');
  });

  it('detects proof claim contradictions, localizes assets, and generates PII redaction tracks (#26-#28, #32)', () => {
    const conflicts = detectClaimContradictions([
      { id: 'c1', metricKey: 'uptime_sla', metricValue: '99.9', metricUnit: '%', claimText: '99.9% SLA', status: 'current' },
      { id: 'c2', metricKey: 'uptime_sla', metricValue: '95.0', metricUnit: '%', claimText: '95% SLA', status: 'current' },
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.metricKey).toBe('uptime_sla');

    const fr = buildLocalizedAsset({
      title: 'Security Overview Deal Room',
      summary: 'Case study on invoice automation',
      locale: 'fr',
    });
    expect(fr.translatedTitle.toLowerCase()).toContain('sécurité');
    expect(fr.dubbingManifest.voiceProfile).toContain('fr-FR');

    const track = buildRedactionTrack({
      detections: [
        { text: 'secret@client.com', source: 'screen', startMs: 4000, endMs: 7000 },
        { text: 'Acme Corp', source: 'speech', startMs: 9000, endMs: 11000 },
      ],
    });
    expect(track.blurBoxes).toHaveLength(1);
    expect(track.audioBleeps).toHaveLength(1);
    expect(track.ffmpegFilterGraph).toContain('drawbox=');
    expect(track.ffmpegFilterGraph).toContain('volume=0');
  });

  it('solves RFP CSV questionnaires with evidence, runs Council Red-Team review, and ingests call transcripts (#29-#31)', () => {
    const rows = parseRfpCsv(
      'Category,Question\nSecurity,Do you support SOC2 Type II and EU data residency?\nCommercial,Do you support Mars orbital hosting?',
    );
    expect(rows).toHaveLength(2);
    const solved = solveRfpQuestions(rows, [
      { id: 'f1', title: 'Security Posture', text: 'Elephant operates with SOC2 Type II controls and strict EU data residency in Cloudflare EU jurisdiction.' },
    ]);
    expect(solved[0]?.confidence).toBe('high');
    expect(solved[0]?.needsReview).toBe(false);
    expect(solved[1]?.needsReview).toBe(true);

    const redTeam = runBuyerRedTeamReview({
      accountName: 'Acme Corp',
      proposalText: 'Our revolutionary game-changer platform solves everything with 100% guaranteed success.',
    });
    expect(redTeam.critiques).toHaveLength(6);
    expect(redTeam.dealKillers.length).toBeGreaterThan(0);

    const call = ingestSalesCallTranscript(
      'Buyer CFO: We love the workflow, it saved our team 10 hours a week, but we need SOC2 compliance before replacing DocSend.\nOps Lead: Manual billing is slow and painful.',
    );
    expect(call.competitors).toContain('Docsend');
    expect(call.objections.some((o) => o.category === 'Security & Legal')).toBe(true);
    expect(call.quotes.length).toBeGreaterThan(0);
    expect(call.painPoints.length).toBeGreaterThan(0);
  });

  it('skips CSV headers and short questions, and caps RFP ingest at 200 rows (#29)', () => {
    const parsed = parseRfpCsv('Category,Question\nSecurity,ok\nSecurity,Do you support SSO?\n\n');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.question).toBe('Do you support SSO?');

    const overCap = parseRfpCsv(['Question', ...Array.from({ length: 205 }, (_, i) => `Q${String(i).padStart(3, '0')} extra`)].join('\n'));
    expect(overCap).toHaveLength(200);
  });

  it('fails closed on RFP answers with no grounded evidence (#29)', () => {
    const solved = solveRfpQuestions(
      [{ category: 'Security', question: 'Do you support Mars orbital hosting?' }],
      [{ id: 'f1', title: 'Billing FAQ', text: 'Invoices are issued monthly in EUR.' }],
    );
    expect(solved).toHaveLength(1);
    expect(solved[0]?.needsReview).toBe(true);
    expect(solved[0]?.confidence).toBe('low');
    expect(solved[0]?.citations).toEqual([]);
    expect(solved[0]?.answer).toContain('Requires SME review');
    expect(solved[0]?.answer).not.toContain('Invoices are issued');
  });

  it('ignores stale claims, matching values, and sub-1% numeric drift (#32)', () => {
    const none = detectClaimContradictions([
      { id: 'c1', metricKey: 'Uptime_SLA', metricValue: '99.9', metricUnit: '%', claimText: 'a', status: 'current' },
      { id: 'c2', metricKey: 'uptime_sla', metricValue: ' 99.9 ', metricUnit: '%', claimText: 'b', status: 'current' },
      { id: 'c3', metricKey: 'uptime_sla', metricValue: '95.0', metricUnit: '%', claimText: 'stale', status: 'stale' },
      { id: 'c4', metricKey: 'uptime_sla', metricValue: '99.91', metricUnit: '%', claimText: 'drift', status: 'current' },
    ]);
    expect(none).toHaveLength(0);

    const high = detectClaimContradictions([
      { id: 'a', metricKey: 'savings', metricValue: '$100,000', metricUnit: '', claimText: 'a', status: 'current' },
      { id: 'b', metricKey: 'savings', metricValue: '$80,000', metricUnit: '', claimText: 'b', status: 'current' },
    ]);
    expect(high).toHaveLength(1);
    expect(high[0]?.severity).toBe('high');
  });

  it('classifies API secrets as redaction targets and emits a no-op filter when empty (#28)', () => {
    const track = buildRedactionTrack({
      detections: [
        { text: 'sk_live_abcdefghijklmnopqrstuv', source: 'screen', startMs: 1000, endMs: 4000 },
        { text: 'secret@client.com', source: 'speech', startMs: 2000 },
      ],
    });
    expect(track.blurBoxes[0]?.reason).toBe('secret');
    expect(track.audioBleeps).toHaveLength(1);
    expect(track.ffmpegFilterGraph).toContain('drawbox=');

    const empty = buildRedactionTrack({ detections: [] });
    expect(empty.ffmpegFilterGraph).toBe('null');
  });
});
