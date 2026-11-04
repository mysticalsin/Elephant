import { describe, expect, it } from 'vitest';
import { sessionIdHash } from './sessions.js';
import {
  VIEWER_COOKIE_MAX_TOKENS,
  VIEWER_SESSION_MAX_MS,
  newViewerSessionToken,
  parseViewerCookie,
  serializeViewerCookie,
  viewerSessionExpiry,
  withNewViewerToken,
} from './viewer.js';

const tok = (c: string) => c.repeat(43);
const NOW = 1_700_000_000_000;

describe('viewerSessionExpiry', () => {
  it('is the share expiry when that comes first, else seven days', () => {
    expect(viewerSessionExpiry(NOW + 1000, NOW)).toBe(NOW + 1000);
    expect(viewerSessionExpiry(NOW + 30 * 86_400_000, NOW)).toBe(NOW + VIEWER_SESSION_MAX_MS);
    expect(viewerSessionExpiry(null, NOW)).toBe(NOW + VIEWER_SESSION_MAX_MS);
    expect(VIEWER_SESSION_MAX_MS).toBe(7 * 86_400_000);
  });
});

describe('newViewerSessionToken', () => {
  it('returns a 256-bit token and the pepper HMAC of it, never the token itself', async () => {
    const a = await newViewerSessionToken('pepper');
    const b = await newViewerSessionToken('pepper');
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.idHash).toBe(await sessionIdHash('pepper', a.token));
    expect(a.idHash).not.toContain(a.token);
    expect(a.idHash).not.toBe(await sessionIdHash('other', a.token));
  });
});

describe('viewer cookie tokens', () => {
  it('parses only well-formed tokens, without repeats, at most five', () => {
    expect(parseViewerCookie(undefined)).toEqual([]);
    expect(parseViewerCookie('')).toEqual([]);
    expect(parseViewerCookie(`bad.${tok('a')}..${tok('b')}.${tok('a')}.x y`)).toEqual([
      tok('a'),
      tok('b'),
    ]);
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(tok).join('.');
    expect(parseViewerCookie(many)).toEqual(['a', 'b', 'c', 'd', 'e'].map(tok));
    expect(VIEWER_COOKIE_MAX_TOKENS).toBe(5);
  });

  it('puts a new token first and drops the oldest beyond five', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(tok);
    expect(withNewViewerToken(five, tok('f'))).toEqual(['f', 'a', 'b', 'c', 'd'].map(tok));
    expect(withNewViewerToken([tok('a')], tok('b'))).toEqual([tok('b'), tok('a')]);
    expect(withNewViewerToken([tok('a'), tok('b')], tok('b'))).toEqual([tok('b'), tok('a')]);
  });

  it('serialises with dots and round-trips', () => {
    const tokens = [tok('a'), tok('b')];
    expect(parseViewerCookie(serializeViewerCookie(tokens))).toEqual(tokens);
  });
});
