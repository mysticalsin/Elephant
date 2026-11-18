export type AllowlistCheck = { ok: true; origin: string } | { ok: false; message: string };

export type ServerUrlCheck =
  { ok: true; origin: string; url: string } | { ok: false; message: string };

const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);

function ipv4Blocked(host: string): boolean {
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return false;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 255) return true;
  if (a >= 224) return true;
  return false;
}

/** True for a dotted IPv4 or a bracketed IPv6 literal, including ones that are not private. */
function isIpLiteral(hostname: string): boolean {
  if (hostname.includes(':')) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

function ipv6Blocked(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === '::' || host === '::1') return true;
  if (
    host.startsWith('fe80:') ||
    host.startsWith('fe8') ||
    host.startsWith('fe9') ||
    host.startsWith('fea') ||
    host.startsWith('feb')
  ) {
    return (
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb')
    );
  }
  if (host.startsWith('fc') || host.startsWith('fd')) return true;
  if (host.startsWith('ff')) return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mapped?.[1] && (ipv4Blocked(mapped[1]) || isIpLiteral(mapped[1]))) return true;
  return host.includes(':');
}

function hostBlocked(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTS.has(host) || host.endsWith('.localhost')) return true;
  if (host.includes(':') || host.startsWith('[')) return ipv6Blocked(host);
  if (isIpLiteral(host)) return true;
  return false;
}

function parseHttps(input: string): { ok: true; url: URL } | { ok: false; message: string } {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, message: 'Enter an https address' };
  }
  if (url.protocol !== 'https:') return { ok: false, message: 'The address must be https' };
  if (url.username !== '' || url.password !== '') {
    return { ok: false, message: 'The address must not contain a username or password' };
  }
  if (url.hash !== '') return { ok: false, message: 'The address must not contain a fragment' };
  if (hostBlocked(url.hostname)) {
    return { ok: false, message: 'That address is not allowed' };
  }
  return { ok: true, url };
}

function originOf(url: URL): string {
  const port = url.port === '' || url.port === '443' ? '' : `:${url.port}`;
  return `https://${url.hostname.toLowerCase()}${port}`;
}

/** An allowlist row: https origin, no userinfo, no path, no IP, no private host. */
export function checkAllowlistOrigin(input: string): AllowlistCheck {
  const parsed = parseHttps(input.trim());
  if (!parsed.ok) return parsed;
  const { url } = parsed;
  if (url.pathname !== '/' || url.search !== '') {
    return { ok: false, message: 'An allowlist entry is an origin, with no path' };
  }
  return { ok: true, origin: originOf(url) };
}

/** The saved server URL: https, no userinfo, and its origin is on the allowlist. */
export function checkServerUrl(input: string, allowlist: readonly string[]): ServerUrlCheck {
  const parsed = parseHttps(input.trim());
  if (!parsed.ok) return parsed;
  const { url } = parsed;
  if (url.search !== '')
    return { ok: false, message: 'The server address must not contain a query' };
  const origin = originOf(url);
  if (!allowlist.includes(origin)) {
    return { ok: false, message: 'That host is not on the allowlist' };
  }
  return { ok: true, origin, url: url.toString() };
}
