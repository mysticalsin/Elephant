import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types.js';

const OCTET = /^(0|[1-9]\d{0,2})$/;
const HEXTET = /^[0-9a-f]{1,4}$/i;

function parseIpv4(ip: string): number[] | undefined {
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every((p) => OCTET.test(p))) return undefined;
  const octets = parts.map(Number);
  return octets.every((o) => o <= 255) ? octets : undefined;
}

/** Returns the eight hextets of an IPv6 address, or undefined if it is not valid. */
function parseIpv6(ip: string): number[] | undefined {
  const halves = ip.split('::');
  if (halves.length > 2) return undefined;
  const groups = (s: string | undefined) => (s === undefined || s === '' ? [] : s.split(':'));
  const compressed = halves.length === 2;
  let head = groups(halves[0]);
  let tail = groups(halves[1]);

  // An embedded IPv4 address is only valid as the final 32 bits.
  const finalGroups = compressed ? tail : head;
  const last = finalGroups[finalGroups.length - 1];
  if (last?.includes('.')) {
    const v4 = parseIpv4(last);
    if (!v4) return undefined;
    const expanded = [
      ...finalGroups.slice(0, -1),
      (((v4[0] ?? 0) << 8) | (v4[1] ?? 0)).toString(16),
      (((v4[2] ?? 0) << 8) | (v4[3] ?? 0)).toString(16),
    ];
    if (compressed) tail = expanded;
    else head = expanded;
  }

  const present = [...head, ...tail];
  if (!present.every((g) => HEXTET.test(g))) return undefined;
  if (compressed ? present.length > 7 : present.length !== 8) return undefined;
  const zeros = Array.from({ length: 8 - present.length }, () => '0');
  return [...head, ...(compressed ? zeros : []), ...tail].map((g) => parseInt(g, 16));
}

/** Truncated client address for rate limits and logs: IPv4 /24, IPv6 /48, else `unknown`. */
export function ipPrefix(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const v4 = parseIpv4(ip);
  if (v4) return `${v4[0]}.${v4[1]}.${v4[2]}.0/24`;
  const h = parseIpv6(ip);
  if (!h) return 'unknown';
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
    // IPv4-mapped IPv6 address
    return `${(h[6] ?? 0) >> 8}.${(h[6] ?? 0) & 0xff}.${(h[7] ?? 0) >> 8}.0/24`;
  }
  return `${h
    .slice(0, 3)
    .map((x) => x.toString(16))
    .join(':')}::/48`;
}

/** Per-request context: the truncated client IP (from CF-Connecting-IP). */
export const requestContext: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('ipPrefix', ipPrefix(c.req.header('CF-Connecting-IP')));
  await next();
};
