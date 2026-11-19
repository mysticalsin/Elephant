import { describe, expect, it } from 'vitest';
import { userLimitSubject } from '../src/limit-subject.js';

describe('userLimitSubject', () => {
  it('keeps production and development on the user id alone', () => {
    expect(userLimitSubject('production', 'U1', '203.0.113.9')).toBe('U1');
    expect(userLimitSubject('development', 'U1', '203.0.113.9')).toBe('U1');
    expect(userLimitSubject('production', 'U1', undefined)).toBe('U1');
  });

  it('gives the e2e environment a bucket per client /24', () => {
    expect(userLimitSubject('e2e', 'U1', '10.247.247.1')).toBe('U1:10.247.247.0/24');
    expect(userLimitSubject('e2e', 'U1', '10.247.247.9')).toBe('U1:10.247.247.0/24');
    expect(userLimitSubject('e2e', 'U1', '10.251.251.1')).toBe('U1:10.251.251.0/24');
    expect(userLimitSubject('e2e', 'U1', undefined)).toBe('U1:unknown');
  });
});
