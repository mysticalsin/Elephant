import { describe, expect, it } from 'vitest';
import { fetchMe, safeNext } from '@/lib/auth';
import { MEMBER, json, stubApi } from './helpers';

describe('safeNext()', () => {
  it.each([
    ['/customers', '/customers'],
    ['/videos/01ABC?t=30#x', '/videos/01ABC?t=30#x'],
    ['/', '/'],
  ])('keeps the same-origin path %s', (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'customers',
    '//evil.example/x',
    '///evil.example',
    'https://evil.example/x',
    'http://localhost:8788/x',
    'javascript:alert(1)',
    '/\\evil.example',
    '/sign-in',
    '/sign-in?next=/x',
  ])('falls back to the library for %s', (input) => {
    expect(safeNext(input)).toBe('/');
  });
});

describe('fetchMe()', () => {
  it('returns the user', async () => {
    stubApi({ '/api/me': () => json({ user: MEMBER }) });
    await expect(fetchMe()).resolves.toEqual(MEMBER);
  });

  it('returns null on 401 and throws on other failures', async () => {
    stubApi({ '/api/me': () => json({ error: { code: 'unauthenticated' } }, 401) });
    await expect(fetchMe()).resolves.toBeNull();
    stubApi({ '/api/me': () => json({ error: { code: 'internal' } }, 500) });
    await expect(fetchMe()).rejects.toMatchObject({ status: 500 });
  });
});
