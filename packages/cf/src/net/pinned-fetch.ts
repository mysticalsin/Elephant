/**
 * RED stand-in for VIS-07. Hostname match only (equality, suffix, or substring).
 * Redirects are followed and the bearer token stays on the request. No timeout,
 * no response cap, no IP-literal refusal. The table tests fail here on purpose.
 */

export const PINNED_FETCH_MAX_REDIRECTS = 3;

export type PinnedFetchReason =
  'off_allowlist' | 'redirect' | 'timeout' | 'too_big' | 'unreachable';

export type PinnedFetchResult =
  { ok: true; response: Response; url: string } | { ok: false; reason: PinnedFetchReason };

export interface PinnedFetchInit {
  allowlist: readonly string[];
  token: string;
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

function looseHost(url: string, allowlist: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return allowlist.some((entry) => {
    let allowed: URL;
    try {
      allowed = new URL(entry);
    } catch {
      return false;
    }
    const want = allowed.hostname.toLowerCase();
    const raw = url.toLowerCase();
    return (
      host === want ||
      host.endsWith(`.${want}`) ||
      want.endsWith(`.${host}`) ||
      host.startsWith(`${want}.`) ||
      raw.includes(want)
    );
  });
}

/** Insecure fetch used so the VIS-07 table can fail before the pin is implemented. */
export async function pinnedFetch(
  url: string,
  init: PinnedFetchInit,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PinnedFetchResult> {
  if (!looseHost(url, init.allowlist)) return { ok: false, reason: 'off_allowlist' };
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${init.token}`);
  let current = new URL(url.trim()).href;
  const method = init.method ?? 'GET';
  const body = init.body ?? undefined;
  for (let hop = 0; hop < 10; hop += 1) {
    const response = await fetchImpl(current, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: init.signal,
    });
    if (response.status < 300 || response.status >= 400) {
      return { ok: true, response, url: current };
    }
    const location = response.headers.get('location');
    if (!location) return { ok: true, response, url: current };
    try {
      current = new URL(location, current).href;
    } catch {
      return { ok: true, response, url: current };
    }
  }
  return { ok: false, reason: 'redirect' };
}
