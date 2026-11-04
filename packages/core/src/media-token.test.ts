import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MEDIA_TOKEN_TTL_MS,
  isSafeMediaKey,
  signMediaToken,
  verifyMediaToken,
} from './media-token.js';

const SECRET = 'media-secret-0123456789abcdef0123456789';
const NOW = 1_700_000_000_000;
const A = 'videos/vid-a/versions/ver-a/';
const B = 'videos/vid-b/versions/ver-b/';
const SOURCE_A = 'videos/vid-a/versions/ver-a-source/original.mp4';

const claims = { prefix: A, sourceKey: SOURCE_A, exp: NOW + MEDIA_TOKEN_TTL_MS };
const sign = (c = claims) => signMediaToken(c, SECRET);
const verify = (token: string, key: string, method: 'GET' | 'PUT', now = NOW) =>
  verifyMediaToken(token, { key, method }, SECRET, now);

describe('media token', () => {
  it('has a six hour TTL', () => {
    expect(MEDIA_TOKEN_TTL_MS).toBe(6 * 60 * 60 * 1000);
  });

  it('is compact base64url(claims).base64url(hmac)', async () => {
    const token = await sign();
    const [payload, sig, ...rest] = token.split('.');
    expect(rest).toEqual([]);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())).toEqual(claims);
    expect(sig).toBe(
      createHmac('sha256', SECRET)
        .update(payload ?? '')
        .digest('base64url'),
    );
  });

  it('allows GET of the source and of keys under the prefix', async () => {
    const token = await sign();
    expect(await verify(token, SOURCE_A, 'GET')).toBe('allowed');
    expect(await verify(token, `${A}analysis/media.json`, 'GET')).toBe('allowed');
    expect(await verify(token, `${A}hls/720p/seg_00001.ts`, 'GET')).toBe('allowed');
  });

  it('allows PUT only under the prefix', async () => {
    const token = await sign();
    expect(await verify(token, `${A}frames/0.jpg`, 'PUT')).toBe('allowed');
    expect(await verify(token, SOURCE_A, 'PUT')).toBe('forbidden');
  });

  it('never allows PUT of the source key, even when it sits under the prefix', async () => {
    const token = await sign({ prefix: A, sourceKey: `${A}source.mp4`, exp: NOW + 1000 });
    expect(await verify(token, `${A}source.mp4`, 'GET')).toBe('allowed');
    expect(await verify(token, `${A}source.mp4`, 'PUT')).toBe('forbidden');
  });

  it('keeps one version token out of another prefix', async () => {
    const token = await sign();
    expect(await verify(token, `${B}analysis/media.json`, 'GET')).toBe('forbidden');
    expect(await verify(token, `${B}frames/0.jpg`, 'PUT')).toBe('forbidden');
    // a sibling that merely shares the prefix characters is not under the prefix
    expect(await verify(token, A.slice(0, -1) + '2/x', 'GET')).toBe('forbidden');
  });

  it('rejects an expired token', async () => {
    const token = await sign();
    expect(await verify(token, `${A}x`, 'GET', claims.exp - 1)).toBe('allowed');
    expect(await verify(token, `${A}x`, 'GET', claims.exp)).toBe('unauthenticated');
  });

  it('rejects tampered claims, tampered signatures and tokens signed with another secret', async () => {
    const token = await sign();
    const [payload = '', sig = ''] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, prefix: B })).toString('base64url');
    expect(await verify(`${forged}.${sig}`, `${B}x`, 'GET')).toBe('unauthenticated');
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect(await verify(`${payload}.${flipped}`, `${A}x`, 'GET')).toBe('unauthenticated');
    expect(await verify(`${payload}.${sig.slice(0, -1)}`, `${A}x`, 'GET')).toBe('unauthenticated');
    const other = await signMediaToken(claims, 'another-secret-0123456789abcdef012345');
    expect(await verify(other, `${A}x`, 'GET')).toBe('unauthenticated');
  });

  it.each(['', 'abc', '.', 'a.b.c', '!!!.???', `${'x'.repeat(10_000)}.y`])(
    'rejects the malformed token %j',
    async (token) => {
      expect(await verify(token, `${A}x`, 'GET')).toBe('unauthenticated');
    },
  );

  it('rejects correctly signed claims that are not well formed', async () => {
    const bad = async (c: unknown) => {
      const payload = Buffer.from(JSON.stringify(c)).toString('base64url');
      const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
      return verify(`${payload}.${sig}`, `${A}x`, 'GET');
    };
    expect(await bad({ prefix: A, sourceKey: SOURCE_A })).toBe('unauthenticated');
    expect(await bad({ prefix: A, sourceKey: SOURCE_A, exp: 'soon' })).toBe('unauthenticated');
    expect(await bad({ prefix: 'videos/no-slash', sourceKey: SOURCE_A, exp: NOW + 1 })).toBe(
      'unauthenticated',
    );
    expect(await bad([A])).toBe('unauthenticated');
  });

  it('checks the key before the prefix: traversal and odd keys are forbidden even under the prefix', async () => {
    const token = await sign();
    for (const key of [
      `${A}../${B}x`,
      `${A}a/../b`,
      `${A}a..b`,
      `${A}a//b`,
      `/${A}x`,
      `${A}a\\b`,
      `${A}a\u0000b`,
      `${A}a\nb`,
      `${A}a\u007fb`,
      '',
    ]) {
      expect(await verify(token, key, 'GET'), JSON.stringify(key)).toBe('forbidden');
      expect(await verify(token, key, 'PUT'), JSON.stringify(key)).toBe('forbidden');
    }
  });

  it('refuses to sign a prefix without a trailing slash or an unsafe prefix/source', async () => {
    await expect(sign({ ...claims, prefix: 'videos/a' })).rejects.toThrow(/prefix/);
    await expect(sign({ ...claims, prefix: '../x/' })).rejects.toThrow(/prefix/);
    await expect(sign({ ...claims, sourceKey: '../etc/passwd' })).rejects.toThrow(/source/);
    await expect(sign({ ...claims, exp: Number.NaN })).rejects.toThrow(/exp/);
  });
});

describe('isSafeMediaKey', () => {
  it('accepts ordinary object keys', () => {
    expect(isSafeMediaKey('videos/01J/versions/01K/hls/480p/seg_00000.ts')).toBe(true);
    expect(isSafeMediaKey('a b/ünï.jpg')).toBe(true);
  });
  it('rejects empty, overlong and unsafe keys', () => {
    expect(isSafeMediaKey('')).toBe(false);
    expect(isSafeMediaKey('a'.repeat(1025))).toBe(false);
    expect(isSafeMediaKey('a/../b')).toBe(false);
  });
});
