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
});
