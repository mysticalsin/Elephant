import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ADMIN_LINK_TTL_MS, hashAdminLinkToken, newAdminLinkToken } from './admin-link.js';
import { BASE64URL_256BIT } from './crypto.js';

describe('admin link tokens', () => {
  it('are 256-bit random base64url strings', () => {
    const a = newAdminLinkToken();
    expect(a).toMatch(BASE64URL_256BIT);
    expect(newAdminLinkToken()).not.toBe(a);
  });

  it('are stored as plain SHA-256 hex so the operator CLI can compute the hash without a secret', async () => {
    expect(await hashAdminLinkToken('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });

  it('live for 15 minutes', () => {
    expect(ADMIN_LINK_TTL_MS).toBe(15 * 60 * 1000);
  });
});
