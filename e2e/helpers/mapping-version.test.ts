import { describe, expect, it } from 'vitest';
import { versionCheckMatches } from './mapping-version';

describe('versionCheckMatches', () => {
  it('does not treat a later mapping version as version 1', () => {
    expect(versionCheckMatches(2)).toBe(false);
    expect(versionCheckMatches(12)).toBe(false);
  });
});
