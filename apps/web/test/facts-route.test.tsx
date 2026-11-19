import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createRoutes } from '@/router';
import { MEMBER, json, renderRoutes, signedInAs, stubApi } from './helpers';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const fact = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  company: 'mantu',
  kind: 'rate_card',
  subject: 'TEST consultant day',
  value: 'EUR 0',
  source: 'The TEST consultant day rate is EUR 0.',
  ownerSection: 'bid.pricing',
  verifiedAt: null,
  reviewDueAt: 1_600_000_000_000,
  overdue: true,
  updatedAt: 1_700_000_000_000,
};

describe('company facts screen', () => {
  it('shows an empty register and one New fact action', async () => {
    stubApi({
      ...signedInAs({ ...MEMBER, sections: ['bid', 'bid.pricing'] }),
      '/api/bids/facts': () => json({ facts: [] }),
      '/api/bids/facts/overdue': () => json({ facts: [] }),
    });
    renderRoutes(createRoutes, ['/bids/facts']);
    expect(await screen.findByRole('heading', { name: 'Company facts' })).toBeInTheDocument();
    expect(await screen.findByText('No company facts')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'New fact' })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Overdue' })).not.toBeInTheDocument();
  });

  it('lists an overdue fact for its owner', async () => {
    stubApi({
      ...signedInAs({ ...MEMBER, sections: ['bid', 'bid.pricing'] }),
      '/api/bids/facts': () => json({ facts: [fact] }),
      '/api/bids/facts/overdue': () => json({ facts: [fact] }),
    });
    renderRoutes(createRoutes, ['/bids/facts']);
    expect(await screen.findByRole('heading', { name: 'Overdue' })).toBeInTheDocument();
    expect(screen.getAllByText('TEST consultant day').length).toBeGreaterThan(0);
  });

  it('does not say Proposal Studio, name a host, or say demo or beta', () => {
    const files = ['src/routes/facts.tsx', 'src/routes/fact-new.tsx', 'src/routes/fact.tsx'];
    for (const file of files) {
      const text = readFileSync(join(root, file), 'utf8');
      expect(text).not.toMatch(/Proposal Studio/);
      expect(text).not.toMatch(/Cloudflare/);
      expect(text).not.toMatch(/\bdemo\b/i);
      expect(text).not.toMatch(/\bbeta\b/i);
    }
  });
});
