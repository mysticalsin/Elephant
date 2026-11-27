import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { CloudflareAccessVerifier } from '../src/access/verifier.js';

const TEAM = 'acme.cloudflareaccess.com';
const AUD = 'aud-staff-tag';
const NOW = 1_700_000_000_000;

interface Pair {
  privateKey: CryptoKey;
  jwk: JWK;
}
async function makeKey(kid: string): Promise<Pair> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' } };
}

let k1: Pair;
let k2: Pair;
beforeAll(async () => {
  k1 = await makeKey('k1');
  k2 = await makeKey('k2');
});

function sign(
  key: Pair,
  claims: Record<string, unknown> = {},
  opts: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; kid?: string } = {},
) {
  return new SignJWT({ email: 'Owner.Person@Vision.invalid', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? key.jwk.kid ?? '' })
    .setAudience(opts.aud ?? AUD)
    .setIssuer(opts.iss ?? `https://${TEAM}`)
    .setIssuedAt(Math.floor(NOW / 1000))
    .setNotBefore(opts.nbf ?? Math.floor(NOW / 1000) - 10)
    .setExpirationTime(opts.exp ?? Math.floor(NOW / 1000) + 600)
    .sign(key.privateKey);
}

function verifier(keysets: JWK[][], clockMs = { t: NOW }) {
  const urls: string[] = [];
  let call = 0;
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const keys = keysets[Math.min(call++, keysets.length - 1)] ?? [];
    return new Response(JSON.stringify({ keys }), { status: 200 });
  };
  const v = new CloudflareAccessVerifier({
    teamDomain: TEAM,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    clock: { now: () => clockMs.t },
  });
  return { v, urls, clockMs };
}

describe('CloudflareAccessVerifier', () => {
  it('returns the normalized email of a valid token and reads the team certs URL', async () => {
    const { v, urls } = verifier([[k1.jwk]]);
    expect(await v.verify(await sign(k1), AUD)).toBe('owner.person@vision.invalid');
    expect(urls).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });

  it('accepts an audience array that contains the expected tag', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(await v.verify(await sign(k1, {}, { aud: ['other', AUD] }), AUD)).toBe(
      'owner.person@vision.invalid',
    );
  });

  it('rejects a wrong audience', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(await v.verify(await sign(k1, {}, { aud: 'someone-else' }), AUD)).toBeNull();
  });

  it('rejects a wrong issuer', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(
      await v.verify(await sign(k1, {}, { iss: 'https://evil.cloudflareaccess.com' }), AUD),
    ).toBeNull();
  });

  it('rejects an expired token and a token that is not valid yet', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(
      await v.verify(await sign(k1, {}, { exp: Math.floor(NOW / 1000) - 120 }), AUD),
    ).toBeNull();
    expect(
      await v.verify(await sign(k1, {}, { nbf: Math.floor(NOW / 1000) + 3600 }), AUD),
    ).toBeNull();
  });

  it('rejects a bad signature (signed by another key under a known kid)', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(await v.verify(await sign(k2, {}, { kid: 'k1' }), AUD)).toBeNull();
  });

  it('rejects garbage, a missing email and an alg=none token', async () => {
    const { v } = verifier([[k1.jwk]]);
    expect(await v.verify('not-a-jwt', AUD)).toBeNull();
    expect(await v.verify(await sign(k1, { email: undefined }), AUD)).toBeNull();
    const none = `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ email: 'a@mantu.com', aud: AUD }))}.`;
    expect(await v.verify(none, AUD)).toBeNull();
  });

  it('refetches the keys on an unknown kid, then accepts it', async () => {
    const { v, urls, clockMs } = verifier([[k1.jwk], [k1.jwk, k2.jwk]]);
    expect(await v.verify(await sign(k1), AUD)).not.toBeNull();
    clockMs.t += 31_000; // past the refetch cooldown
    expect(await v.verify(await sign(k2), AUD)).toBe('owner.person@vision.invalid');
    expect(urls).toHaveLength(2);
  });

  it('caches keys for an hour, and a stream of unknown kids cannot force a refetch every request', async () => {
    const { v, urls, clockMs } = verifier([[k1.jwk]]);
    await v.verify(await sign(k1), AUD);
    await v.verify(await sign(k1), AUD);
    expect(urls).toHaveLength(1);
    // Unknown kid: refetch is allowed only after the cooldown, and then only once.
    clockMs.t += 31_000;
    const unknown = await sign(k2);
    expect(await v.verify(unknown, AUD)).toBeNull();
    expect(await v.verify(unknown, AUD)).toBeNull();
    expect(urls).toHaveLength(2);
    clockMs.t += 61 * 60_000;
    await v.verify(await sign(k1, {}, { exp: Math.floor((clockMs.t + 600_000) / 1000) }), AUD);
    expect(urls).toHaveLength(3);
  });

  it('rejects a token with no exp claim (it would never expire)', async () => {
    const { v } = verifier([[k1.jwk]]);
    const noExp = await new SignJWT({ email: 'a@mantu.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setAudience(AUD)
      .setIssuer(`https://${TEAM}`)
      .setIssuedAt(Math.floor(NOW / 1000))
      .sign(k1.privateKey);
    expect(await v.verify(noExp, AUD)).toBeNull();
  });

  it('remembers a failed certs fetch for the cooldown, so a down endpoint is not hit by every request', async () => {
    const clockMs = { t: NOW };
    let calls = 0;
    const v = new CloudflareAccessVerifier({
      teamDomain: TEAM,
      fetchImpl: (async () => {
        calls += 1;
        return new Response('nope', { status: 503 });
      }) as unknown as typeof fetch,
      clock: { now: () => clockMs.t },
    });
    const token = await sign(k1);
    for (let i = 0; i < 5; i += 1) expect(await v.verify(token, AUD)).toBeNull();
    expect(calls).toBe(1);
    clockMs.t += 31_000;
    await v.verify(token, AUD);
    expect(calls).toBe(2);
  });

  it('does not hang on a certs endpoint that never answers: the request is aborted after a few seconds', async () => {
    let signal: AbortSignal | undefined;
    const v = new CloudflareAccessVerifier({
      teamDomain: TEAM,
      fetchImpl: ((_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }) as unknown as typeof fetch,
      clock: { now: () => NOW },
      fetchTimeoutMs: 20,
    });
    expect(await v.verify(await sign(k1), AUD)).toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it('fails closed when the certs endpoint is down', async () => {
    const v = new CloudflareAccessVerifier({
      teamDomain: TEAM,
      fetchImpl: (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch,
      clock: { now: () => NOW },
    });
    expect(await v.verify(await sign(k1), AUD)).toBeNull();
  });
});
