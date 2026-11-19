import { describe, expect, it } from 'vitest';
import { canActForSection } from '../access/roles.js';
import { isOverdue, parseFactDraft, registerFillBlock } from './register.js';

const draft = {
  company: 'mantu',
  kind: 'fact',
  subject: 'legal_name',
  value: 'TEST Mantu Group',
  source: 'The legal name is TEST Mantu Group.',
  ownerSection: 'bid.qualify',
  reviewDueAt: 1_800_000_000_000,
};

describe('company fact rules', () => {
  it('accepts a Mantu fact whose source contains the value', () => {
    expect(parseFactDraft(draft)).toMatchObject({
      company: 'mantu',
      kind: 'fact',
      value: 'TEST Mantu Group',
      ownerSection: 'bid.qualify',
    });
  });

  it('accepts an Amaris rate card and a skill', () => {
    expect(
      parseFactDraft({
        ...draft,
        company: 'amaris',
        kind: 'rate_card',
        subject: 'TEST consultant day',
        value: 'EUR 0',
        source: 'The TEST consultant day rate is EUR 0.',
        ownerSection: 'bid.pricing',
      }).kind,
    ).toBe('rate_card');
    expect(
      parseFactDraft({
        ...draft,
        kind: 'skill',
        subject: 'TEST Person',
        value: 'delivery lead',
        source: 'TEST Person is a delivery lead.',
        ownerSection: 'bid.solution',
      }).kind,
    ).toBe('skill');
  });

  it('rejects a value that is not in the source, an empty value, and a third company', () => {
    expect(() => parseFactDraft({ ...draft, value: 'TEST Other' })).toThrow(/not in the source/);
    expect(() => parseFactDraft({ ...draft, value: '   ' })).toThrow(/value is required/);
    expect(() => parseFactDraft({ ...draft, company: 'other' })).toThrow(/company/);
  });

  it('marks a fact overdue only before the review instant', () => {
    expect(isOverdue(100, 101)).toBe(true);
    expect(isOverdue(100, 100)).toBe(false);
    expect(isOverdue(100, 99)).toBe(false);
  });

  it('blocks prefill until the fact is verified and the review is not overdue', () => {
    const now = 1_000;
    expect(registerFillBlock(null, now)).toBe('missing');
    expect(registerFillBlock({ verifiedAt: null, reviewDueAt: 2_000 }, now)).toBe('unverified');
    expect(registerFillBlock({ verifiedAt: 1, reviewDueAt: 500 }, now)).toBe('overdue');
    expect(registerFillBlock({ verifiedAt: 1, reviewDueAt: 1_000 }, now)).toBeNull();
  });

  it('lets platform admin or the owner section act, and nobody else', () => {
    expect(canActForSection(['bid', 'bid.pricing'], 'bid.pricing')).toBe(true);
    expect(canActForSection(['bid', 'bid.solution'], 'bid.pricing')).toBe(false);
    expect(canActForSection(['bid', 'platform.admin'], 'bid.pricing')).toBe(true);
    expect(canActForSection(['bid'], 'bid.pricing')).toBe(false);
  });
});
