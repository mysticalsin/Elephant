import { describe, expect, it } from 'vitest';
import { slugify } from './slug.js';

describe('slugify', () => {
  it.each([
    ['Data & AI', 'data-and-ai'],
    ['  Cloud   Migration  ', 'cloud-migration'],
    ['Éco-Système Numérique', 'eco-systeme-numerique'],
    ['Finance / ERP (SAP)', 'finance-erp-sap'],
    ['日本語', ''],
    ['---', ''],
  ])('%s -> %s', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it('caps the length without a trailing hyphen', () => {
    const slug = slugify(`${'a'.repeat(59)} bbb`);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });
});
