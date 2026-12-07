import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createRoutes } from '@/router';
import { json, renderRoutes, signedInAs, stubApi } from '../../test/helpers';

describe('GTM & Marketing Command Center', () => {
  it('renders campaigns, funnels, and public SEO Proof Hub link for bid-authorized users', async () => {
    stubApi({
      ...signedInAs({
        id: '01ADM',
        email: 'casey@mantu.com',
        name: 'Casey',
        role: 'admin',
        sections: ['bid', 'platform.admin'],
      }),
      '/api/gtm/campaigns': () =>
        json({
          items: [
            {
              id: '01CAMP',
              name: 'Q4 Freight Blitz',
              slug: 'q4-freight-blitz',
              description: '',
              channel: 'abm',
              status: 'active',
              utmSource: 'linkedin',
              utmMedium: 'paid',
              utmCampaign: 'q4-freight',
              shortCode: 'q4-freight',
              shortUrl: 'https://elephant.test/go/q4-freight',
              targetUrl: '/solutions',
              goalConversions: 40,
              funnel: {
                click: 120,
                impression: 450,
                otp_verified: 32,
                watched_50: 21,
                download: 18,
                conversion: 9,
              },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
        }),
      '/api/gtm/abm/batches': () => json({ items: [] }),
      '/api/gtm/experiments': () => json({ items: [] }),
      '/api/gtm/lead-magnets': () => json({ items: [] }),
      '/api/gtm/widgets': () => json({ items: [] }),
      '/api/gtm/battlecards': () => json({ items: [] }),
      '/api/gtm/playbooks': () => json({ objections: [], signals: [] }),
    });

    const view = renderRoutes(createRoutes, ['/bids/gtm']);
    expect(await screen.findByRole('heading', { level: 1, name: 'GTM & Marketing' })).toBeInTheDocument();
    expect(await screen.findByText('Q4 Freight Blitz')).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open SEO Proof Hub/i })).toBeInTheDocument();
    view.unmount();
  });
});
