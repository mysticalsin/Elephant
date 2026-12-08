import { describe, expect, it } from 'vitest';
import { SECTIONS } from '@vision/core';
import { navFor } from './nav';

describe('navFor', () => {
  it('shows Vision library, screenings, documents, and E-Signature to a manager without GTM or admin', () => {
    const nav = navFor(['videos', 'shares']);
    expect(nav.primary.map((item) => item.label)).toEqual([
      'Library',
      'Customers',
      'Anonymised',
      'Search',
      'My screenings',
      'Documents',
      'Deal rooms',
      'E-Signature',
    ]);
    expect(nav.admin).toEqual([]);
  });

  it('never exposes legacy PreSales, Bid Pipeline, or third-party reference names for any role', () => {
    const all = navFor([...SECTIONS]);
    const labels = [...all.primary, ...all.admin].map((item) => item.label);
    const paths = [...all.primary, ...all.admin].map((item) => item.to);
    expect(labels).not.toContain('Bid Pipeline');
    expect(labels).not.toContain('Company facts');
    expect(labels).not.toContain('Content factory');
    expect(labels.some((l) => /Aria|Macro|Selix|DocuSign|Cal\.diy/i.test(l))).toBe(false);
    expect(paths.some((to) => to.startsWith('/bids'))).toBe(false);
    expect(labels).toContain('Messages');
    expect(labels).toContain('Landing Pages');
    expect(labels).toContain('E-Signature');
    expect(labels).toContain('Calendar');
    expect(labels).toContain('Integrations');
  });

  it("puts today's admin screens under platform.admin and Access under access.admin", () => {
    const platform = navFor(['platform.admin', 'videos']);
    expect(platform.admin.map((item) => item.label)).toContain('Upload');
    expect(platform.admin.map((item) => item.label)).not.toContain('Access');

    const access = navFor(['access.admin']);
    expect(access.admin.map((item) => item.label)).toEqual(['Access']);
    expect(access.primary).toEqual([]);

    const admin = navFor([...SECTIONS]);
    expect(admin.admin.map((item) => item.label)).toEqual([
      'Dashboard',
      'Upload',
      'Review queue',
      'Videos',
      'All screenings',
      'Documents & storage',
      'Analytics',
      'Users',
      'Settings',
      'Platform & scale',
      'Audit log',
      'Privacy',
      'Access',
    ]);
  });

  it('shows Knowledge on its own, and only for the knowledge section', () => {
    const only = navFor(['knowledge']);
    expect(only.primary.map((item) => item.to)).toEqual(['/knowledge']);
    expect(only.primary.map((item) => item.label)).toEqual(['Knowledge']);
    expect(only.admin).toEqual([]);

    expect(navFor(['platform.admin']).admin.map((item) => item.label)).not.toContain('Knowledge');
    expect(navFor(['platform.admin']).primary.map((item) => item.label)).not.toContain('Knowledge');
    expect(navFor([...SECTIONS]).primary.map((item) => item.label)).toContain('Knowledge');
    expect(navFor([...SECTIONS]).admin.map((item) => item.label)).not.toContain('Knowledge');
  });
});
