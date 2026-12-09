import { describe, expect, it } from 'vitest';
import { SECTIONS } from '@vision/core';
import { navFor, unifiedSidebarFor } from './nav';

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

describe('unifiedSidebarFor', () => {
  it('groups daily workspaces cleanly with zero duplicate paths across the unified sidebar', () => {
    const sidebar = unifiedSidebarFor([...SECTIONS], { isGtmRuntime: true });

    expect(sidebar.hasAnyGtm).toBe(true);
    expect(sidebar.workspace.map((item) => item.label)).toEqual([
      'Home',
      'Messages',
      'Inbox',
      'Calendar',
      'Docs',
      'Tasks',
    ]);
    expect(sidebar.growth.map((item) => item.label)).toEqual([
      'LinkedIn & Outreach',
      'Contacts & Deals',
      'Event Planning',
      'Landing Pages',
      'Elephant AI',
      'Claude Studio',
    ]);
    expect(sidebar.closingMediaTitle).toBe('Closing & Media');
    expect(sidebar.closingMedia.map((item) => item.label)).toEqual([
      'E-Signature',
      'Videos',
      'Screenings',
      'Documents',
    ]);
    expect(sidebar.settingsTitle).toBe('Workspace Settings');
    expect(sidebar.settings.map((item) => item.label)).toEqual([
      'Integrations',
      'Rain Playbooks',
      'Knowledge',
      'Security & Ops',
    ]);
    expect(sidebar.settings.find((item) => item.to === '/gtm/ops')?.adminOnly).toBe(true);
    expect(sidebar.admin.length).toBeGreaterThan(0);

    const allPaths = [
      ...sidebar.workspace,
      ...sidebar.growth,
      ...sidebar.closingMedia,
      ...sidebar.settings,
      ...sidebar.admin,
    ].map((item) => item.to);
    expect(new Set(allPaths).size).toBe(allPaths.length);
    expect(sidebar.primaryAll.map((item) => item.to)).toEqual([
      ...sidebar.workspace,
      ...sidebar.growth,
      ...sidebar.closingMedia,
    ].map((item) => item.to));
  });

  it('hides Security & Ops from non-admin GTM members while keeping Workspace Settings intact', () => {
    const sidebar = unifiedSidebarFor(
      ['gtm.crm', 'gtm.connections', 'gtm.skills', 'gtm.outreach', 'gtm.inbox', 'gtm.agent', 'knowledge'],
      { isGtmRuntime: true },
    );
    expect(sidebar.settings.map((item) => item.label)).toEqual([
      'Integrations',
      'Rain Playbooks',
      'Knowledge',
    ]);
    expect(sidebar.settings.some((item) => item.to === '/gtm/ops')).toBe(false);
    expect(sidebar.admin).toEqual([]);
  });

  it('never duplicates the root path when GTM sections exist without embedded GTM runtime', () => {
    const sidebar = unifiedSidebarFor([...SECTIONS], { isGtmRuntime: false });
    const rootItems = sidebar.primaryAll.filter((item) => item.to === '/');
    expect(rootItems).toHaveLength(1);
    expect(sidebar.closingMedia.find((item) => item.label === 'Library')?.to).toBe('/library');
  });

  it('returns Library & Media only for non-GTM staff without duplicate paths', () => {
    const sidebar = unifiedSidebarFor(['videos', 'shares'], { isGtmRuntime: false });
    expect(sidebar.hasAnyGtm).toBe(false);
    expect(sidebar.workspace).toEqual([]);
    expect(sidebar.growth).toEqual([]);
    expect(sidebar.closingMediaTitle).toBe('Library & Media');
    expect(sidebar.settings).toEqual([]);
    expect(sidebar.admin).toEqual([]);
    const paths = sidebar.primaryAll.map((item) => item.to);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
