import { describe, expect, it } from 'vitest';
import { isGroupSignInDomain, RAIN_GROUP_SIGN_IN_DOMAINS } from './group-domains.js';

describe('Rain sign-in domains', () => {
  it('lists Rain and matches that domain exactly', () => {
    expect([...RAIN_GROUP_SIGN_IN_DOMAINS]).toEqual(['rain.app']);
    expect(isGroupSignInDomain('rain.app')).toBe(true);
    expect(isGroupSignInDomain(' Rain.APP ')).toBe(true);
    expect(isGroupSignInDomain('sub.rain.app')).toBe(false);
    expect(isGroupSignInDomain('rain.app.evil.test')).toBe(false);
    expect(isGroupSignInDomain('gmail.com')).toBe(false);
  });
});
