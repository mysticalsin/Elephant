import { describe, expect, it } from 'vitest';
import { ACTIONS, can, type Action } from '../authz.js';
import { SEEDED_ROLES, SECTIONS, sectionLabel } from './roles.js';

const byName = (name: string) => {
  const role = SEEDED_ROLES.find((item) => item.name === name);
  if (!role) throw new Error(`missing seeded role ${name}`);
  return role;
};

describe('seeded roles', () => {
  it('lists the sections fixed in code', () => {
    expect([...SECTIONS]).toEqual([
      'videos',
      'shares',
      'bid',
      'bid.qualify',
      'bid.solution',
      'bid.pricing',
      'bid.pricing.approve',
      'bid.drafting',
      'bid.reviews',
      'bid.approve',
      'winloss',
      'knowledge',
      'knowledge.read',
      'knowledge.admin',
      'access.admin',
      'platform.admin',
    ]);
  });

  it('gives each seeded role its sections', () => {
    expect(SEEDED_ROLES.map((role) => ({ name: role.name, sections: [...role.sections] }))).toEqual(
      [
        { name: 'Admin', sections: [...SECTIONS] },
        { name: 'Manager', sections: ['videos', 'shares'] },
        {
          name: 'Bid manager',
          sections: [
            'bid',
            'bid.qualify',
            'bid.solution',
            'bid.pricing',
            'bid.drafting',
            'bid.reviews',
            'winloss',
            'knowledge.read',
          ],
        },
        {
          name: 'Bid contributor',
          sections: ['bid', 'bid.solution', 'bid.drafting', 'knowledge.read'],
        },
        {
          name: 'Pricing approver',
          sections: ['bid', 'bid.pricing', 'bid.pricing.approve'],
        },
        { name: 'Reviewer', sections: ['bid', 'bid.reviews'] },
        {
          name: 'Director',
          sections: ['bid', 'bid.qualify', 'bid.approve', 'winloss', 'knowledge.read'],
        },
      ],
    );
  });

  it('keeps Manager on exactly the access a member has today', () => {
    const sections = byName('Manager').sections;
    for (const action of ACTIONS) {
      expect(can({ sections }, action), action).toBe(can('member', action));
    }
  });

  it('lets Admin perform every known action', () => {
    const sections = byName('Admin').sections;
    for (const action of ACTIONS) expect(can({ sections }, action), action).toBe(true);
  });

  it('denies an unknown action and an unknown section', () => {
    expect(can({ sections: ['videos'] }, 'not.an.action' as Action)).toBe(false);
    expect(can({ sections: ['not-a-section'] }, 'video.read_published')).toBe(false);
  });

  it('names every section in words, never as a raw key', () => {
    for (const section of SECTIONS) {
      const label = sectionLabel(section);
      expect(label, section).not.toBe(section);
      expect(label, section).not.toMatch(/\./);
    }
    expect(sectionLabel('bid')).toBe('Bid Pipeline');
    expect(sectionLabel('knowledge')).toBe('Knowledge');
  });
});
