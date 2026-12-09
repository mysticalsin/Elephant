import { describe, expect, it } from 'vitest';
import {
  auditConversionAsset,
  buildSolutionHubPages,
  buildWidgetEmbedScript,
  buildWidgetEmbedSnippet,
  computeVariantLift,
  matchProofForAccount,
  parseAbmCsv,
  parseLeadEmail,
  resolveFirmographicContext,
  selectExperimentVariant,
  type ExperimentVariantMetrics,
} from './index.js';

describe('ABM CSV factory & firmographic personalization (#1, #2)', () => {
  it('parses quoted CSV rows, deduplicates by domain, and derives names from domain', () => {
    const csv = [
      'company,domain,industry,persona,pain_point',
      '"Acme Freight, Inc.",https://www.acme-freight.io/about,Logistics,VP Operations,"Manual invoice handoffs"',
      'Acme Duplicate,acme-freight.io,Logistics,CFO,Costs',
      ',northstar-bank.com,Financial Services,CISO,Audit readiness',
    ].join('\n');

    const rows = parseAbmCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      companyName: 'Acme Freight, Inc.',
      domain: 'acme-freight.io',
      industry: 'Logistics',
      persona: 'VP Operations',
      painPoint: 'Manual invoice handoffs',
    });
    expect(rows[1]?.companyName).toBe('Northstar Bank');
    expect(rows[1]?.domain).toBe('northstar-bank.com');
  });

  it('matches highest-scoring customer proof videos by sector & pain point', () => {
    const videos = [
      { id: 'v1', title: 'Retail checkout optimization', sectors: ['Retail'], summary: 'Store speed' },
      {
        id: 'v2',
        title: 'Northwind Freight invoice automation',
        sectors: ['Logistics'],
        summary: 'Cut manual invoice processing from 11 minutes to 30 seconds',
      },
    ];
    const ranked = matchProofForAccount(
      {
        companyName: 'Acme Freight',
        industry: 'Logistics',
        persona: 'VP Ops',
        painPoint: 'manual invoice processing',
      },
      videos,
      2,
    );
    expect(ranked[0]?.id).toBe('v2');
  });

  it('resolves dynamic firmographic edge context from known ABM record or cold domain', () => {
    const cold = resolveFirmographicContext({ domain: 'apex-freight.com' });
    expect(cold.matched).toBe(true);
    expect(cold.companyName).toBe('Apex Freight');
    expect(cold.industry).toBe('Logistics & Supply Chain');

    const known = resolveFirmographicContext({
      knownAbmAccount: {
        companyName: 'Meridian Energy',
        domain: 'meridian.energy',
        industry: 'Energy',
        persona: 'Head of Procurement',
        painPoint: 'RFP turnaround speed',
        landingSlug: 'meridian-energy-q4',
      },
    });
    expect(known.recommendedLandingSlug).toBe('meridian-energy-q4');
    expect(known.headline).toContain('Meridian Energy');
  });
});

describe('A/B & Multi-Armed Bandit UCB1 experimentation (#7)', () => {
  const variants: ExperimentVariantMetrics[] = [
    {
      id: 'var_a',
      variantKey: 'control',
      label: 'Control',
      weight: 50,
      configJson: { headline: 'A' },
      impressions: 200,
      conversions: 20,
    },
    {
      id: 'var_b',
      variantKey: 'proof_first',
      label: 'Proof First',
      weight: 50,
      configJson: { headline: 'B' },
      impressions: 200,
      conversions: 48,
    },
  ];

  it('routes traffic to the stronger arm in bandit_ucb1 mode and explores zero-impression arms first', () => {
    const chosen = selectExperimentVariant(
      { allocationMode: 'bandit_ucb1', visitorSeed: 'seed-1' },
      variants,
    );
    expect(chosen.id).toBe('var_b');

    const withUnseen: ExperimentVariantMetrics[] = [
      ...variants,
      {
        id: 'var_c',
        variantKey: 'fresh',
        label: 'Fresh',
        weight: 50,
        configJson: {},
        impressions: 0,
        conversions: 0,
      },
    ];
    const explored = selectExperimentVariant(
      { allocationMode: 'bandit_ucb1', visitorSeed: 'seed-2' },
      withUnseen,
    );
    expect(explored.id).toBe('var_c');
  });

  it('computes conversion rates, relative lift, and statistical confidence', () => {
    const report = computeVariantLift(variants);
    expect(report[0]?.conversionRate).toBe(10);
    expect(report[1]?.conversionRate).toBe(24);
    expect(report[1]?.liftVsControlPct).toBe(140);
    expect(report[1]?.confidencePct).toBeGreaterThan(99);
  });
});

describe('Programmatic SEO Proof Hub, Widgets, Lead Magnets & CRO Audit (#3, #4, #9)', () => {
  it('groups approved stories into SEO pages with valid Schema.org VideoObject JSON-LD', () => {
    const pages = buildSolutionHubPages(
      [
        {
          id: 'vid1',
          title: 'Northwind Freight Case Study',
          summary: 'Cut invoice latency 90%',
          durationSeconds: 185,
          sector: 'Logistics & Supply Chain',
          useCase: 'Invoice Automation',
          publishedAt: Date.UTC(2026, 10, 1),
          anonymized: true,
        },
      ],
      [{ id: 'f1', label: 'Payback', value: '62 days', category: 'ROI' }],
      'https://elephant.example',
    );
    expect(pages).toHaveLength(1);
    expect(pages[0]?.path).toBe('/solutions/logistics-supply-chain/invoice-automation');
    expect(pages[0]?.jsonLd['@type']).toBe('CollectionPage');
    const list = (pages[0]?.jsonLd.mainEntity as { itemListElement: { item: Record<string, unknown> }[] })
      .itemListElement;
    expect(list[0]?.item['@type']).toBe('VideoObject');
    expect(list[0]?.item.duration).toBe('PT3M5S');
  });

  it('generates clean embed snippets and scripts', () => {
    const snippet = buildWidgetEmbedSnippet('https://elephant.example/', '01WIDGET');
    expect(snippet).toContain('data-elephant-widget="01WIDGET"');
    expect(snippet).toContain('https://elephant.example/api/public/gtm/widgets/01WIDGET/embed.js');

    const script = buildWidgetEmbedScript('https://elephant.example', {
      id: '01WIDGET',
      name: 'Proof Carousel',
      kind: 'proof_carousel',
      theme: 'dark',
    });
    expect(script).toContain('/embed/01WIDGET?theme=dark');
  });

  it('distinguishes corporate vs free webmail addresses for lead magnets', () => {
    expect(parseLeadEmail('jane@gmail.com')?.isCorporate).toBe(false);
    const corp = parseLeadEmail('VP.Ops@northwind-freight.com');
    expect(corp?.isCorporate).toBe(true);
    expect(corp?.company).toBe('Northwind Freight');
  });

  it('fail-closes invalid lead emails and still treats plus-addressed work mail as corporate', () => {
    expect(parseLeadEmail('')).toBeNull();
    expect(parseLeadEmail('not-an-email')).toBeNull();
    expect(parseLeadEmail('a@b@c.com')).toBeNull();
    expect(parseLeadEmail('user@.example.com')).toBeNull();
    expect(parseLeadEmail('user@example.com.')).toBeNull();
    expect(parseLeadEmail('  jane@Yahoo.FR ')).toEqual({
      email: 'jane@yahoo.fr',
      domain: 'yahoo.fr',
      company: '',
      isCorporate: false,
    });
    expect(parseLeadEmail('ops@proton.me')?.isCorporate).toBe(false);
    expect(parseLeadEmail('ops@icloud.com')?.isCorporate).toBe(false);

    const plus = parseLeadEmail('Ops+Pilot@acme-freight.com');
    expect(plus).toEqual({
      email: 'ops+pilot@acme-freight.com',
      domain: 'acme-freight.com',
      company: 'Acme Freight',
      isCorporate: true,
    });
  });

  it('scores conversion assets via CRO playbook rules', () => {
    const strong = auditConversionAsset({
      headline: 'Cut Freight Invoice Cycles by 90% in 30 Days',
      hasSpecificMetric: true,
      hasVerifiedVideoProof: true,
      ctaLabel: 'Unlock the Freight Proof Pack',
      fieldCount: 1,
    });
    expect(strong.grade).toBe('A');
    expect(strong.score).toBeGreaterThanOrEqual(90);

    const weak = auditConversionAsset({
      headline: 'Welcome',
      hasSpecificMetric: false,
      hasVerifiedVideoProof: false,
      ctaLabel: 'Submit',
      fieldCount: 6,
    });
    expect(weak.grade).toBe('D');
    expect(weak.recommendations.length).toBeGreaterThanOrEqual(4);
  });
});
