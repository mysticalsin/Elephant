import { describe, expect, it } from 'vitest';
import { buildNameIndex, findMatches, WEAK_CONFIDENCE } from './match.js';

describe('common name containment', () => {
  it('caps a common name found only inside a longer token, and keeps a whole-token hit at 1', () => {
    const index = buildNameIndex([{ id: 'apple', name: 'Apple', aliases: [] }]);

    const inside = findMatches('Pineapple season', index);
    expect(inside).toHaveLength(1);
    expect(inside[0]?.customerId).toBe('apple');
    expect(inside[0]?.confidence).toBeLessThanOrEqual(WEAK_CONFIDENCE);

    const whole = findMatches('Apple', index);
    expect(whole).toHaveLength(1);
    expect(whole[0]?.customerId).toBe('apple');
    expect(whole[0]?.confidence).toBe(1);
  });

  it('caps a capitalized close spelling that contains the common name, and keeps a whole token and a typo', () => {
    const index = buildNameIndex([{ id: 'general', name: 'General', aliases: [] }]);

    const inside = findMatches('Generally speaking, the plan held.', index);
    expect(inside).toHaveLength(1);
    expect(inside[0]?.customerId).toBe('general');
    expect(inside[0]?.text).toBe('Generally');
    expect(inside[0]?.confidence).toBeLessThanOrEqual(WEAK_CONFIDENCE);

    expect(findMatches('General', index)[0]?.confidence).toBe(1);

    const typo = findMatches('Genral', index);
    expect(typo).toHaveLength(1);
    expect(typo[0]?.text).toBe('Genral');
    expect(typo[0]?.confidence).toBeGreaterThan(WEAK_CONFIDENCE);
  });
});
