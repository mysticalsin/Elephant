import { describe, expect, it } from 'vitest';
import { composePage, storySource } from './landing.js';
import {
  columnHolds,
  composeLanding,
  contrastHolds,
  landingBrandSlug,
  critiqueLandingSurface,
  reviewLandingPack,
  rgbCssToHex,
  fontHolds,
  landingDocumentSentence,
  landingType,
  reconLandingType,
  titleMotionHolds,
  landingSurface,
  runDesignFactory,
  runLandingFactory,
  recordTitleMotion,
  surveyLanding,
  titleTimingHolds,
  verifyPackSwatch,
  viewportHolds,
  type LandingPack,
  type ObservedLanding,
} from './landing-pack.js';

describe('landing pack', () => {
  it('wears the company pack on a bid page and none when the page is anonymized', () => {
    const bid = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    expect(landingBrandSlug({ slug: bid, name: 'Rain', anonymized: false })).toBe('rain');
    expect(landingBrandSlug({ slug: 'rain', name: 'Rain', anonymized: false })).toBe('rain');
    expect(landingBrandSlug({ slug: 'rain', name: 'Rain', anonymized: true })).toBeNull();
    expect(landingBrandSlug({ slug: bid, name: 'Rain', anonymized: true })).toBeNull();
    expect(
      JSON.stringify(composeLanding({ customer: 'rain', reducedMotion: true })),
    ).not.toContain('Art Director');
  });

  it('does not pass an unknown customer as a Rain landing', () => {
    const pack = composeLanding({ customer: 'other', reducedMotion: true });
    expect(pack.page.name).toBe('other');
    expect(pack.page.slug).toBe('unknown');
    expect(pack.artifacts['qa-report']).toEqual(
      expect.objectContaining({
        passed: false,
        findings: expect.arrayContaining(['The page is not a Rain landing.']),
      }),
    );
    expect(JSON.stringify(pack)).not.toContain('Art Director');
  });

  it('fails review when the asset film is not the film the page plays', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const page = composePage({ customer: 'rain', story: storySource(null) });
    expect(page?.videos.map((video) => ({ src: video.src, poster: video.poster }))).toEqual([
      { src: '/landings/rain.mp4', poster: '/landings/rain.jpg' },
    ]);
    const assets = pack.artifacts['asset-manifest'] as {
      film: string;
      poster: string;
      logo: string;
    };
    expect(assets.film).toBe('/landings/rain.mp4');
    const swapped = reviewLandingPack({
      ...pack,
      artifacts: {
        ...pack.artifacts,
        'asset-manifest': { ...assets, film: '/landings/rain-data.mp4' },
      },
    });
    expect(swapped.passed).toBe(false);
    expect(swapped.findings).toContain('The film does not match the brand.');
  });

  it('rejects low-contrast dark accent text on Averse paper and keeps Pousse lime', () => {
    expect(contrastHolds('#243843', '#16232A')).toBe(false);
    expect(contrastHolds('#C7DF4E', '#16232A')).toBe(true);
    expect(contrastHolds('rgb(199, 223, 78)', '#16232A')).toBe(true);
    expect(contrastHolds('nope', '#000000')).toBe(false);
  });

  it('does not count transparent ink as solid black', () => {
    expect(contrastHolds('rgba(0, 0, 0, 0)', '#ffffff')).toBe(false);
    expect(contrastHolds('rgba(0, 0, 0, 0.05)', '#ffffff')).toBe(false);
    expect(contrastHolds('color(srgb 0 0 0 / 0)', '#ffffff')).toBe(false);
    expect(contrastHolds('rgba(0, 0, 0, 1)', '#ffffff')).toBe(true);
  });

  it('names the page Rain at /for/rain', () => {
    expect(composeLanding({ customer: 'Montu', reducedMotion: true }).page.slug).toBe('unknown');
    const pack = composeLanding({ customer: 'Rain', reducedMotion: true });
    expect(pack.page.slug).toBe('rain');
    expect(pack.page.name).toBe('Rain');
    expect(pack.page.name).not.toBe('Montu');
    expect(pack.page.createLabel).toBe('Create the Rain link');
    expect(pack.page.openLabel).toBe('Open Rain');
    expect(pack.page.motion).toBe('off');
    expect(pack.page.background).toBe('#16232A');
    expect(pack.page.accent).toBe('#243843');
    expect(pack.page.highlight).toBe('#C7DF4E');
    expect(pack.page.font).toBe('Bricolage Grotesque');
    expect(JSON.stringify(pack)).not.toContain('Art Director');
    expect(reviewLandingPack(pack).passed).toBe(true);
  });

  it('fails when the recon report, the design tokens, and the widths do not match the pack', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const lied: LandingPack = {
      ...pack,
      artifacts: {
        ...pack.artifacts,
        'recon-report': { customer: 'Other', address: '/for/other', ask: 'no' },
        'design-tokens': {
          font: 'Arial',
          background: '#000000',
          accent: '#111111',
          highlight: '#222222',
        },
        'responsive-spec': { widths: [390], type: 'phone only' },
      },
    };
    const review = reviewLandingPack(lied);
    expect(review.passed).toBe(false);
    expect(review.findings).toEqual([
      'The recon report does not match the pack.',
      'The design tokens do not match the pack.',
      'The responsive spec does not match the pack.',
    ]);
    const tokens = pack.artifacts['design-tokens'] as {
      font: string;
      background: string;
      accent: string;
      highlight: string;
    };
    const tokensOnly = reviewLandingPack({
      ...pack,
      artifacts: {
        ...pack.artifacts,
        'design-tokens': { ...tokens, font: 'Arial' },
      },
    });
    expect(tokensOnly.findings).toEqual(['The design tokens do not match the pack.']);
  });

  it('resolves the spoken name Rain to the same page', () => {
    const pack = composeLanding({ customer: 'Rain', reducedMotion: false });
    expect(pack.page.slug).toBe('rain');
    expect(pack.page.name).toBe('Rain');
    expect(pack.page.motion).toBe('on');
  });

  it('fails when the ink, the muted ink, and the accent ink do not match', () => {
    const rain = landingType('rain');
    expect(rain).toEqual({ ink: '#FFFFFF', muted: '#C8D3D6', accentInk: '#C7DF4E' });
    expect(landingType('other')).toBeNull();
    if (!rain) return;
    expect(reconLandingType('Rain', rain).passed).toBe(true);
    const lied = reconLandingType('rain', {
      ink: '#17241E',
      muted: '#3F5148',
      accentInk: '#F4F1EA',
    });
    expect(lied.passed).toBe(false);
    expect(lied.findings).toEqual([
      'The ink does not match the pack.',
      'The muted ink does not match the pack.',
      'The accent ink does not match the pack.',
    ]);
    const mutedOnly = reconLandingType('rain', { ...rain, muted: '#999999' });
    expect(mutedOnly.findings).toEqual(['The muted ink does not match the pack.']);
  });

  it('refuses a pack that still says Montu or drops an artifact', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const artifacts = { ...pack.artifacts };
    delete artifacts['motion-spec'];
    const broken: LandingPack = {
      ...pack,
      page: { ...pack.page, name: 'Montu', createLabel: 'Create the Montu link' },
      artifacts,
    };
    const review = reviewLandingPack(broken);
    expect(review.passed).toBe(false);
    expect(review.findings.join('\n')).toContain('Montu');
    expect(review.findings.join('\n')).toContain('motion-spec');
  });

  it('accepts a surface that matches the pack and names a drift', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const match = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: pack.page.motion,
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(match.passed).toBe(true);
    const drift = critiqueLandingSurface(
      {
        accent: '#0c5c4e',
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'off',
        animation: 'story-rule',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(drift.passed).toBe(false);
    expect(drift.findings.join('\n')).toContain('Accent');
    expect(drift.findings.join('\n')).toContain('Title motion');
    expect(drift.findings.join('\n')).toContain('work');
  });

  it('measures a flat colour swatch against the pack', () => {
    const same = verifyPackSwatch('#243843', '#243843');
    expect(same.passed).toBe(true);
    expect(same.mismatch).toBe(0);
    expect(same.similarity).toBe(1);
    const other = verifyPackSwatch('#243843', '#0c5c4e');
    expect(other.passed).toBe(false);
    expect(other.mismatch).toBeGreaterThan(0);
    expect(other.similarity).toBeLessThan(1);
  });

  it('turns a computed rgb colour into the pack hex', () => {
    expect(rgbCssToHex('rgb(199, 223, 78)')).toBe('#C7DF4E');
    expect(verifyPackSwatch('#C7DF4E', rgbCssToHex('rgb(199, 223, 78)') ?? '').passed).toBe(true);
    expect(rgbCssToHex('transparent')).toBeNull();
  });

  it('keeps the title rule only when motion is on', () => {
    expect(titleMotionHolds('none', 'off')).toBe(true);
    expect(titleMotionHolds('story-rule', 'off')).toBe(false);
    expect(titleMotionHolds('story-rule', 'on')).toBe(true);
    expect(titleMotionHolds('none', 'on')).toBe(false);
  });

  it('accepts the phone, tablet, and desktop widths from the pack', () => {
    expect(viewportHolds(390)).toBe(true);
    expect(viewportHolds(768)).toBe(true);
    expect(viewportHolds(1280)).toBe(true);
    expect(viewportHolds(400)).toBe(false);
    const pack = composeLanding({ customer: 'rain', reducedMotion: false });
    const spec = pack.artifacts['responsive-spec'] as { widths: number[] };
    expect(spec.widths).toEqual([390, 768, 1280]);
  });

  it('accepts Bricolage Grotesque only when it is the face that paints', () => {
    expect(fontHolds('"Bricolage Grotesque", sans-serif', 'Bricolage Grotesque')).toBe(true);
    expect(fontHolds('Arial, sans-serif', 'Bricolage Grotesque')).toBe(false);
    expect(fontHolds('Arial, "Bricolage Grotesque", sans-serif', 'Bricolage Grotesque')).toBe(
      false,
    );
  });

  it('fails when the painted name is not the pack customer', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const wrong = critiqueLandingSurface(
      {
        name: 'Other',
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        background: pack.page.background,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 1280,
        columns: '1000px',
        mark: '/brand/symbol-white.png',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(wrong.passed).toBe(false);
    expect(wrong.findings.join('\n')).toContain('name');
  });

  it('accepts a computed stack that names the pack face', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const stack = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: pack.page.motion,
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(stack.passed).toBe(true);
    const other = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: 'Arial, sans-serif',
        motion: pack.page.motion,
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(other.passed).toBe(false);
    expect(other.findings.join('\n')).toContain('Font');
    const fallback = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: 'Arial, "Bricolage Grotesque", sans-serif',
        motion: pack.page.motion,
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(fallback.passed).toBe(false);
    expect(fallback.findings.join('\n')).toContain('Font');
  });

  it('rejects a title rule that disagrees with the pack motion', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const running = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'off',
        animation: 'story-rule',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(running.passed).toBe(false);
    expect(running.findings.join('\n')).toContain('Title motion');
    const still = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'on',
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: false },
    );
    expect(still.passed).toBe(false);
    expect(still.findings.join('\n')).toContain('Title motion');
    const held = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'on',
        animation: 'story-rule',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: false },
    );
    expect(held.passed).toBe(true);
  });

  it('lists plain text with the other document files on the page map', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const map = pack.artifacts['page-map'] as { document: string[] };
    expect(map.document).toEqual(['PowerPoint', 'Word proposal', 'Plain text']);
    const dropped: LandingPack = {
      ...pack,
      artifacts: {
        ...pack.artifacts,
        'page-map': { ...map, document: ['PowerPoint', 'Word proposal'] },
      },
    };
    const review = reviewLandingPack(dropped);
    expect(review.passed).toBe(false);
    expect(review.findings.join('\n')).toContain('Plain text');
  });

  it('rejects a viewport that is not a pack width', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const narrow = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'off',
        animation: 'none',
        width: 400,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(narrow.passed).toBe(false);
    expect(narrow.findings.join('\n')).toContain('Viewport');
    const tablet = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 768,
        columns: '200px 200px',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(tablet.passed).toBe(true);
  });

  it('rejects a paper colour that is not the pack ground', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const other = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: 'none',
        background: '#0E0E10',
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(other.passed).toBe(false);
    expect(other.findings.join('\n')).toContain('Paper');
    const held = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: 'none',
        background: rgbCssToHex('rgb(22, 35, 42)') ?? '',
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(held.passed).toBe(true);
  });

  it('requires the supplied Rain mark on the Rain page', () => {
    const rain = composeLanding({ customer: 'rain', reducedMotion: true });
    const rainAssets = rain.artifacts['asset-manifest'] as { logo: string };
    expect(rainAssets.logo).toBe('/brand/symbol-white.png');
    const missing = critiqueLandingSurface(
      {
        accent: rain.page.accent,
        highlight: rain.page.highlight,
        font: rain.page.font,
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: 'none',
        background: rain.page.background,
        mark: null,
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(missing.passed).toBe(false);
    expect(missing.findings.join('\n')).toContain('Mark');
  });

  it('keeps a phone page to one column', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    expect(columnHolds('none')).toBe(true);
    expect(columnHolds('')).toBe(false);
    expect(columnHolds('350px')).toBe(true);
    expect(columnHolds('minmax(0, 1fr)')).toBe(true);
    expect(columnHolds('200px 200px')).toBe(false);
    const split = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: 'minmax(0, 0.9fr) minmax(0, 1.1fr)',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(split.passed).toBe(false);
    expect(split.findings.join('\n')).toContain('column');
    const unread = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: '',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(unread.passed).toBe(false);
    expect(unread.findings.join('\n')).toContain('column');
    const phone = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 390,
        columns: '350px',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(phone.passed).toBe(true);
  });

  it('ignores a motion mark when the title is still', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const still = critiqueLandingSurface(
      {
        accent: pack.page.accent,
        highlight: pack.page.highlight,
        font: pack.page.font,
        motion: 'on',
        animation: 'none',
        width: 390,
        columns: 'none',
        background: pack.page.background,
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
      { customer: 'rain', reducedMotion: true },
    );
    expect(still.passed).toBe(true);
  });

  it('names the document files in the send note', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const spec = pack.artifacts['interaction-spec'] as { document: string };
    expect(spec.document).toContain('PowerPoint');
    expect(spec.document).toContain('Word proposal');
    expect(spec.document).toContain('Plain text');
    expect(landingDocumentSentence()).toBe('PowerPoint, Word proposal, and Plain text');
    const dropped: LandingPack = {
      ...pack,
      artifacts: {
        ...pack.artifacts,
        'interaction-spec': {
          ...spec,
          document: 'One copied link. Download and watermark start off.',
        },
      },
    };
    const review = reviewLandingPack(dropped);
    expect(review.passed).toBe(false);
    expect(review.findings.join('\n')).toContain('document files');
  });

  it('verifies a browser reading of the landing without naming the loop', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const observed: ObservedLanding = {
      accent: 'rgb(36, 56, 67)',
      highlight: 'rgb(199, 223, 78)',
      background: 'rgb(22, 35, 42)',
      font: '"Bricolage Grotesque", sans-serif',
      motion: 'off',
      animation: 'none',
      width: 1280,
      columns: '1000px',
      mark: '/brand/symbol-white.png',
      name: 'Rain',
      regions: ['film', 'work', 'story'],
    };
    const made = runLandingFactory({
      customer: 'Rain',
      reducedMotion: true,
      observed,
    });
    expect(made.passed).toBe(true);
    expect(made.page.name).toBe('Rain');
    expect(made.page.slug).toBe('rain');
    const leaked = JSON.stringify(made);
    expect(leaked).not.toContain('Art Director');
    expect(leaked).not.toContain('Visual Critic');
    expect(leaked).not.toContain('MIMIC');
    const drifted = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed: { ...observed, accent: 'rgb(17, 17, 17)' },
    });
    expect(drifted.passed).toBe(false);
    expect(drifted.findings.join('\n')).toContain('Accent');
    expect(drifted.page).toEqual(pack.page);
    const offered = {
      films: ['/landings/rain.mp4'],
      documents: [{ href: '/api/public/d/tok/pptx' }],
    };
    const files = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed,
      offer: { expected: offered, reading: offered },
    });
    expect(files.passed).toBe(true);
    const wrongFilm = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed,
      offer: {
        expected: offered,
        reading: { films: ['/landings/rain-data.mp4'], documents: offered.documents },
      },
    });
    expect(wrongFilm.passed).toBe(false);
    expect(wrongFilm.findings.join('\n')).toContain(
      'The film on the page does not match the share.',
    );
    const full = {
      films: ['/landings/rain.mp4'],
      documents: [{ label: 'PowerPoint', href: '/api/public/d/tok/pptx' }],
      watermark: 'Ada at Example',
    };
    const file = full.documents[0] ?? { label: 'PowerPoint', href: '/api/public/d/tok/pptx' };
    const held = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed,
      offer: { expected: full, reading: { ...full, watermark: '  Ada at Example  ' } },
    });
    expect(held.passed, held.findings.join('\n')).toBe(true);
    const liedOffer = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed,
      offer: {
        expected: full,
        reading: {
          films: full.films,
          documents: [{ label: 'Word proposal', href: file.href }],
          watermark: 'Someone else',
        },
      },
    });
    expect(liedOffer.passed).toBe(false);
    expect(liedOffer.findings).toEqual([
      'The document names do not match the share.',
      'The watermark does not match the share.',
    ]);
  });

  it('reads a WebKit color(srgb) swatch as the pack colour', () => {
    expect(verifyPackSwatch('#C7DF4E', 'color(srgb 0.780392 0.874510 0.305882)').passed).toBe(true);
    const made = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed: {
        accent: 'color(srgb 0.141176 0.219608 0.262745)',
        highlight: 'color(srgb 0.780392 0.874510 0.305882)',
        background: 'color(srgb 0.086275 0.137255 0.164706)',
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 1280,
        columns: '1000px',
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
    });
    expect(made.passed).toBe(true);
    expect(made.page.name).toBe('Rain');
    const drifted = runLandingFactory({
      customer: 'rain',
      reducedMotion: true,
      observed: {
        accent: 'color(srgb 0.066667 0.066667 0.066667)',
        highlight: 'color(srgb 0.780392 0.874510 0.305882)',
        background: 'color(srgb 0.086275 0.137255 0.164706)',
        font: '"Bricolage Grotesque", sans-serif',
        motion: 'off',
        animation: 'none',
        width: 1280,
        columns: '1000px',
        mark: '/brand/symbol-white.png',
        name: 'Rain',
        regions: ['film', 'work', 'story'],
      },
    });
    expect(drifted.passed).toBe(false);
    expect(drifted.findings.join('\n')).toContain('Accent');
  });

  it('does not finish until the phone, tablet, and desktop have been read', () => {
    const pack = composeLanding({ customer: 'rain', reducedMotion: true });
    const reading = (width: number, columns: string): ObservedLanding => ({
      accent: pack.page.accent,
      highlight: pack.page.highlight,
      background: pack.page.background,
      font: '"Bricolage Grotesque", sans-serif',
      motion: 'off',
      animation: 'none',
      width,
      columns,
      mark: '/brand/symbol-white.png',
      name: 'Rain',
      regions: ['film', 'work', 'story'],
    });
    const made = surveyLanding({
      customer: 'rain',
      reducedMotion: true,
      readings: [reading(1280, '1000px'), reading(390, 'none'), reading(768, '1000px')],
    });
    expect(made.passed).toBe(true);
    expect(made.page.name).toBe('Rain');
    expect(made.page.slug).toBe('rain');
    expect(made.recon.widths).toEqual([390, 768, 1280]);
    expect(JSON.stringify(made.page)).not.toContain('Art Director');
    expect(JSON.stringify(made.recon)).not.toContain('Art Director');
    const desktop = surveyLanding({
      customer: 'rain',
      reducedMotion: true,
      readings: [reading(1280, '1000px')],
    });
    expect(desktop.passed).toBe(false);
    expect(desktop.findings.join('\n')).toContain('width');
    const split = surveyLanding({
      customer: 'rain',
      reducedMotion: true,
      readings: [reading(390, '100px 100px'), reading(768, '1000px'), reading(1280, '1000px')],
    });
    expect(split.passed).toBe(false);
    expect(split.findings.join('\n')).toContain('column');
  });

  it('keeps the title rule at 0.7s ease-out and rejects a different timing', () => {
    const moving = composeLanding({ customer: 'rain', reducedMotion: false });
    const spec = moving.artifacts['motion-spec'] as { duration?: string; easing?: string };
    expect(spec.duration).toBe('0.7s');
    expect(spec.easing).toBe('ease-out');
    expect((moving.artifacts['motion-spec'] as { only?: string }).only).toBe('title-rule');
    const still = composeLanding({ customer: 'rain', reducedMotion: true });
    const quiet = still.artifacts['motion-spec'] as { duration?: string };
    expect(quiet.duration).toBe('0s');
    expect(titleTimingHolds('0.7s', 'ease-out', 'on')).toBe(true);
    expect(titleTimingHolds('700ms', 'cubic-bezier(0, 0, 0.58, 1)', 'on')).toBe(true);
    expect(titleTimingHolds('2s', 'linear', 'on')).toBe(false);
    expect(titleTimingHolds('0s', 'ease', 'off')).toBe(true);
    expect(titleTimingHolds('0.7s', 'ease-out', 'off')).toBe(false);
    const made = recordTitleMotion({
      customer: 'rain',
      reducedMotion: false,
      duration: '0.7s',
      easing: 'ease-out',
    });
    expect(made.passed).toBe(true);
    expect(made.page.name).toBe('Rain');
    expect(made.page.slug).toBe('rain');
    expect(made.motion.duration).toBe('0.7s');
    expect(made.motion.easing).toBe('ease-out');
    expect(JSON.stringify(made.page)).not.toContain('Art Director');
    expect(JSON.stringify(made.motion)).not.toContain('Art Director');
    const drifted = recordTitleMotion({
      customer: 'rain',
      reducedMotion: false,
      duration: '2s',
      easing: 'linear',
    });
    expect(drifted.passed).toBe(false);
    expect(drifted.findings.join('\n')).toContain('timing');
    expect(drifted.page).toEqual(moving.page);
  });

  it('runs the design loop from the page request and keeps the phases off the page', () => {
    const request = { customer: 'rain', reducedMotion: true };
    const shot = (width: number) => ({ observed: landingSurface(request, width), captured: true });
    const made = runDesignFactory({
      ...request,
      read: shot,
      controls: ['Accept', 'Refuse'],
      consoleErrors: [],
      performanceMs: 40,
    });
    expect(made.passed).toBe(true);
    expect(made.page.name).toBe('Rain');
    expect(made.page.slug).toBe('rain');
    const leaked = JSON.stringify(made.page);
    expect(leaked).not.toContain('Art Director');
    expect(leaked).not.toContain('UX Architect');
    expect(leaked).not.toContain('Frontend Builder');
    expect(leaked).not.toContain('Visual Critic');
    let reads = 0;
    const repaired = runDesignFactory({
      ...request,
      read: (width) => {
        reads += 1;
        if (reads <= 3) {
          return {
            observed: { ...landingSurface(request, width), accent: '#111111' },
            captured: true,
          };
        }
        return shot(width);
      },
      controls: ['Accept', 'Refuse'],
      consoleErrors: [],
      performanceMs: 40,
    });
    expect(repaired.passed).toBe(true);
    expect(reads).toBeGreaterThan(3);
    const stuck = runDesignFactory({
      ...request,
      read: (width) => ({
        observed: { ...landingSurface(request, width), accent: '#111111' },
        captured: true,
      }),
      controls: ['Accept', 'Refuse'],
      consoleErrors: [],
      performanceMs: 40,
    });
    expect(stuck.passed).toBe(false);
    expect(stuck.findings.join('\n')).toContain('Accent');
    expect(JSON.stringify(stuck.page)).not.toContain('Visual Critic');
    const blind = runDesignFactory({
      ...request,
      read: () => null,
      controls: ['Refuse'],
      consoleErrors: ['boom'],
      performanceMs: 9000,
    });
    expect(blind.passed).toBe(false);
    expect(blind.findings.join('\n')).toContain('Missing screenshot.');
    expect(blind.findings.join('\n')).toContain('Missing control Accept.');
    expect(blind.findings.join('\n')).toContain('The console reported an error.');
    expect(blind.findings.join('\n')).toContain('The page is too slow.');
    const wide = runDesignFactory({
      ...request,
      read: (width) => ({
        observed: { ...landingSurface(request, width), width: 1280 },
        captured: true,
      }),
      controls: ['Accept', 'Refuse'],
      consoleErrors: [],
      performanceMs: 40,
    });
    expect(wide.passed).toBe(false);
    expect(wide.findings.join('\n')).toContain('The screenshot is not the requested width.');
    expect(JSON.stringify(wide.page)).not.toContain('Art Director');
    const pack = composeLanding(request);
    const map = pack.artifacts['page-map'] as { regions: string[] };
    const splitScene = reviewLandingPack({
      ...pack,
      artifacts: { ...pack.artifacts, 'page-map': { ...map, regions: ['film', 'story'] } },
    });
    expect(splitScene.passed).toBe(false);
    expect(splitScene.findings.join('\n')).toContain('The page is not one scene.');
    const motion = pack.artifacts['motion-spec'] as { only?: string };
    const extraMotion = reviewLandingPack({
      ...pack,
      artifacts: { ...pack.artifacts, 'motion-spec': { ...motion, only: 'scroll' } },
    });
    expect(extraMotion.passed).toBe(false);
    expect(extraMotion.findings.join('\n')).toContain('Motion is only the title rule.');
  });
});
