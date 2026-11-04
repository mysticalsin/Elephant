import type { AccessVerifier, Clock } from '@vision/core';
import { normalizeEmail } from '@vision/core';
import { importJWK, jwtVerify, type JWK } from 'jose';

/** Keys are cached for an hour; an unknown `kid` refetches at most once per cooldown (key rotation, not an oracle). */
const KEY_TTL_MS = 60 * 60_000;
const REFETCH_COOLDOWN_MS = 30_000;
/** The certs endpoint is a third party in the sign-in path: a slow one must not hold sign-ins open. */
const FETCH_TIMEOUT_MS = 3_000;

export interface CloudflareAccessVerifierOptions {
  /** The Zero Trust team domain, e.g. `acme.cloudflareaccess.com`. */
  teamDomain: string;
  clock: Clock;
  fetchImpl?: typeof fetch;
  /** Abort a certs request after this long (default 3 s). */
  fetchTimeoutMs?: number;
}

/**
 * Verifies the JWT Cloudflare Access puts in `Cf-Access-Jwt-Assertion` (RS256, keys from the team's
 * `/cdn-cgi/access/certs`). `jose` (MIT) does the signature and claim checks on Web Crypto; any failure,
 * including an unreachable certs endpoint, is simply "not verified".
 */
export class CloudflareAccessVerifier implements AccessVerifier {
  private keys: { byKid: Map<string, JWK>; fetchedAt: number } | null = null;
  /** When the last certs fetch failed: no new attempt until the cooldown has passed (negative cache). */
  private failedAt: number | null = null;
  private readonly issuer: string;
  private readonly certsUrl: string;

  constructor(private readonly options: CloudflareAccessVerifierOptions) {
    this.issuer = `https://${options.teamDomain}`;
    this.certsUrl = `${this.issuer}/cdn-cgi/access/certs`;
  }

  async verify(token: string, audience: string): Promise<string | null> {
    try {
      const now = this.options.clock.now();
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const jwk = await this.keyFor(header.kid);
          if (!jwk) throw new Error('unknown key');
          return importJWK(jwk, 'RS256');
        },
        {
          algorithms: ['RS256'],
          issuer: this.issuer,
          audience,
          currentDate: new Date(now),
          clockTolerance: 5,
          // A token without an expiry would be valid for ever.
          requiredClaims: ['exp'],
        },
      );
      const email = payload['email'];
      return typeof email === 'string' && email.includes('@') ? normalizeEmail(email) : null;
    } catch {
      return null;
    }
  }

  private async keyFor(kid: string | undefined): Promise<JWK | undefined> {
    if (!kid) return undefined;
    const now = this.options.clock.now();
    const cached = this.keys;
    const fresh = cached !== null && now - cached.fetchedAt < KEY_TTL_MS;
    if (fresh && cached.byKid.has(kid)) return cached.byKid.get(kid);
    const mayRefetch = !fresh || now - cached.fetchedAt >= REFETCH_COOLDOWN_MS;
    if (!mayRefetch) return undefined;
    // A recent failure also blocks: an unreachable endpoint is asked once per cooldown, not once per request.
    if (this.failedAt !== null && now - this.failedAt < REFETCH_COOLDOWN_MS) return undefined;
    try {
      const response = await (this.options.fetchImpl ?? fetch)(this.certsUrl, {
        signal: AbortSignal.timeout(this.options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('certs endpoint refused');
      const body = (await response.json()) as { keys?: JWK[] };
      const byKid = new Map<string, JWK>();
      for (const key of body.keys ?? []) if (key.kid) byKid.set(key.kid, key);
      this.keys = { byKid, fetchedAt: now };
      this.failedAt = null;
      return byKid.get(kid);
    } catch {
      this.failedAt = now;
      return undefined;
    }
  }
}
