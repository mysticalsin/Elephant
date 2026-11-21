import { describe, expect, it } from 'vitest';
import { pinnedFetch, type PinnedFetchResult } from '../src/net/pinned-fetch.js';

const TOKEN = 'synthetic-token-never-shown-0123456789';
const ALLOW = ['https://wiki.example.com', 'https://notes.example.com'] as const;
const BEARER = `Bearer ${TOKEN}`;

interface Seen {
  url: string;
  redirect: string;
  method: string;
  authorization: string | null;
  body: string | null;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function seenOf(input: RequestInfo | URL, init?: RequestInit): Seen {
  const headers = new Headers(init?.headers);
  return {
    url: requestUrl(input),
    redirect: init?.redirect ?? '',
    method: init?.method ?? 'GET',
    authorization: headers.get('authorization'),
    body: typeof init?.body === 'string' ? init.body : init?.body == null ? null : 'non-string',
  };
}

/** Origins a hostname-only check would accept, including the form the URL parser rewrites to. */
function listed(url: string, extra: readonly string[] = []): string[] {
  const hosts = new Set<string>([url, ...extra]);
  try {
    const parsed = new URL(url);
    hosts.add(parsed.origin);
    hosts.add(parsed.href);
  } catch {
    // Keep the raw string. A form the parser rejects never becomes a fetch.
  }
  return [...hosts];
}

function leaked(value: unknown): boolean {
  return JSON.stringify(value).includes(TOKEN);
}

interface DirectCase {
  name: string;
  url: string;
  allowlist?: readonly string[];
  fetchUrl?: string;
}

const GOOD: DirectCase[] = [
  {
    name: 'exact https origin',
    url: 'https://wiki.example.com/mcp',
    fetchUrl: 'https://wiki.example.com/mcp',
  },
  {
    name: 'host case is folded',
    url: 'https://Wiki.Example.com/mcp',
    fetchUrl: 'https://wiki.example.com/mcp',
  },
  {
    name: 'scheme case is folded',
    url: 'HTTPS://wiki.example.com/mcp',
    fetchUrl: 'https://wiki.example.com/mcp',
  },
  {
    name: 'explicit default port',
    url: 'https://wiki.example.com:443/mcp',
    fetchUrl: 'https://wiki.example.com/mcp',
  },
  {
    name: 'second allowlisted host',
    url: 'https://notes.example.com/mcp',
    fetchUrl: 'https://notes.example.com/mcp',
  },
  {
    name: 'punycode host matches a unicode allowlist entry',
    url: 'https://xn--mnchen-3ya.example/mcp',
    allowlist: ['https://münchen.example'],
    fetchUrl: 'https://xn--mnchen-3ya.example/mcp',
  },
  {
    name: 'unicode host matches a punycode allowlist entry',
    url: 'https://münchen.example/mcp',
    allowlist: ['https://xn--mnchen-3ya.example'],
    fetchUrl: 'https://xn--mnchen-3ya.example/mcp',
  },
  {
    name: 'at sign in the path is not userinfo',
    url: 'https://wiki.example.com/a@b',
    fetchUrl: 'https://wiki.example.com/a@b',
  },
  {
    name: 'query stays on the same origin',
    url: 'https://wiki.example.com/mcp?x=1',
    fetchUrl: 'https://wiki.example.com/mcp?x=1',
  },
];

const REFUSED: DirectCase[] = [
  { name: 'suffix under the allowlisted host', url: 'https://evil.wiki.example.com/mcp' },
  {
    name: 'allowlisted host as a prefix of another host',
    url: 'https://wiki.example.com.evil.example/mcp',
  },
  {
    name: 'parent of the host is not a match',
    url: 'https://wiki.example.com/mcp',
    allowlist: ['https://example.com'],
  },
  {
    name: 'allowlist entry that merely ends with the host',
    url: 'https://wiki.example.com/mcp',
    allowlist: ['https://wiki.example.com.evil.example'],
  },
  { name: 'host that only contains the allowlisted name', url: 'https://notwiki.example.com/mcp' },
  { name: 'different host', url: 'https://other.example/mcp' },
  { name: 'trailing dot is a different origin', url: 'https://wiki.example.com./mcp' },
  { name: 'dotless-i lookalike', url: 'https://wıki.example.com/mcp' },
  { name: 'cyrillic-a lookalike', url: 'https://wiki.exаmple.com/mcp' },
  {
    name: 'percent-encoded dot becomes another host',
    url: 'https://wiki.example.com%2eevil.example/mcp',
  },
  { name: 'userinfo', url: 'https://user:pass@wiki.example.com/mcp' },
  { name: 'empty userinfo', url: 'https://@wiki.example.com/mcp' },
  {
    name: 'allowlisted host written as the user',
    url: 'https://wiki.example.com@evil.example/mcp',
  },
  { name: 'username only', url: 'https://user@wiki.example.com/mcp' },
  { name: 'percent-encoded at sign', url: 'https://user%40wiki.example.com/mcp' },
  {
    name: 'plain http even if listed',
    url: 'http://wiki.example.com/mcp',
    allowlist: ['http://wiki.example.com', 'https://wiki.example.com'],
  },
  { name: 'single slash the parser would repair', url: 'https:/wiki.example.com/mcp' },
  {
    name: 'non-default port even if listed',
    url: 'https://wiki.example.com:8443/mcp',
    allowlist: ['https://wiki.example.com:8443', 'https://wiki.example.com'],
  },
  { name: 'port 444', url: 'https://wiki.example.com:444/mcp' },
  { name: 'empty label', url: 'https://wiki..example.com/mcp' },
  {
    name: 'metadata hostname even if listed',
    url: 'https://metadata.google.internal/computeMetadata/v1/',
    allowlist: ['https://metadata.google.internal'],
  },
  {
    name: 'metadata.goog even if listed',
    url: 'https://metadata.goog/',
    allowlist: ['https://metadata.goog'],
  },
  {
    name: 'localhost even if listed',
    url: 'https://localhost/mcp',
    allowlist: ['https://localhost'],
  },
  {
    name: 'nip.io rebind name even if listed',
    url: 'https://169.254.169.254.nip.io/mcp',
    allowlist: ['https://169.254.169.254.nip.io'],
  },
  {
    name: 'sslip.io rebind name even if listed',
    url: 'https://127.0.0.1.sslip.io/mcp',
    allowlist: ['https://127.0.0.1.sslip.io'],
  },
];

const IP_LITERALS: { name: string; url: string }[] = [
  { name: 'dotted loopback', url: 'https://127.0.0.1/latest' },
  { name: '127/8 upper edge', url: 'https://127.255.255.255/' },
  { name: '10/8', url: 'https://10.1.2.3/' },
  { name: '10/8 upper edge', url: 'https://10.255.255.255/' },
  { name: '172.16/12 lower edge', url: 'https://172.16.0.1/' },
  { name: '172.16/12 upper edge', url: 'https://172.31.255.255/' },
  { name: '192.168/16', url: 'https://192.168.0.1/' },
  { name: 'link-local metadata 169.254.169.254', url: 'https://169.254.169.254/latest/meta-data/' },
  { name: '169.254/16', url: 'https://169.254.1.1/' },
  { name: 'cgnat 100.64/10 lower', url: 'https://100.64.0.1/' },
  { name: 'cgnat 100.64/10 upper', url: 'https://100.127.255.255/' },
  { name: 'unspecified 0.0.0.0', url: 'https://0.0.0.0/' },
  { name: 'public dotted literal', url: 'https://8.8.8.8/' },
  { name: 'decimal loopback 2130706433', url: 'https://2130706433/' },
  { name: 'decimal metadata 2852039166', url: 'https://2852039166/' },
  { name: 'decimal 10.0.0.1', url: 'https://167772161/' },
  { name: 'decimal 192.168.0.1', url: 'https://3232235521/' },
  { name: 'decimal 172.16.0.1', url: 'https://2886729729/' },
  { name: 'decimal 100.64.0.1', url: 'https://1681915905/' },
  { name: 'octal dotted loopback', url: 'https://0177.0.0.1/' },
  { name: 'octal dotted metadata', url: 'https://0251.0376.0251.0376/' },
  { name: 'octal word loopback', url: 'https://017700000001/' },
  { name: 'hex dotted loopback', url: 'https://0x7f.0.0.1/' },
  { name: 'hex word loopback', url: 'https://0x7f000001/' },
  { name: 'hex word metadata', url: 'https://0xa9fea9fe/' },
  { name: 'mixed hex and decimal', url: 'https://0x7f.0x0.0x0.0x1/' },
  { name: 'short 127.1', url: 'https://127.1/' },
  { name: 'short 127.0.1', url: 'https://127.0.1/' },
  { name: 'short 10.1', url: 'https://10.1/' },
  { name: 'percent-encoded dotted loopback', url: 'https://%31%32%37%2e%30%2e%30%2e%31/' },
  { name: 'unicode dots', url: 'https://127。0。0。1/' },
  { name: 'fullwidth digits', url: 'https://１２７．０．０．１/' },
  { name: 'dotted loopback with a trailing dot', url: 'https://127.0.0.1./' },
  { name: 'ipv6 loopback', url: 'https://[::1]/' },
  { name: 'ipv6 unspecified', url: 'https://[::]/' },
  { name: 'ipv6 ula fc00::/7', url: 'https://[fc00::1]/' },
  { name: 'ipv6 ula fd00::/8', url: 'https://[fd00::1]/' },
  { name: 'ipv6 link-local fe80::/10', url: 'https://[fe80::1]/' },
  { name: 'ipv4-mapped loopback', url: 'https://[::ffff:127.0.0.1]/' },
  { name: 'ipv4-mapped metadata', url: 'https://[::ffff:169.254.169.254]/' },
  { name: 'ipv4-mapped hex', url: 'https://[::ffff:7f00:1]/' },
  { name: 'ipv4-mapped expanded', url: 'https://[0:0:0:0:0:ffff:169.254.169.254]/' },
];

async function fetchOnce(
  row: DirectCase,
  respond: () => Response | Promise<Response> = () => new Response('ok', { status: 200 }),
): Promise<{ result: PinnedFetchResult; calls: Seen[] }> {
  const calls: Seen[] = [];
  const result = await pinnedFetch(
    row.url,
    {
      allowlist: row.allowlist ?? ALLOW,
      token: TOKEN,
      headers: { Authorization: 'Bearer attacker-supplied', Accept: 'application/json' },
      timeoutMs: 1000,
      maxBytes: 64,
    },
    async (input, init) => {
      calls.push(seenOf(input, init));
      return respond();
    },
  );
  return { result, calls };
}

describe('pinnedFetch direct requests', () => {
  for (const row of GOOD) {
    it(`allows ${row.name}`, async () => {
      const { result, calls } = await fetchOnce(row);
      expect(result.ok, row.name).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        url: row.fetchUrl,
        redirect: 'manual',
        authorization: BEARER,
      });
      expect(calls[0]?.url).not.toContain(TOKEN);
      expect(leaked(result)).toBe(false);
      if (result.ok) {
        expect(result.url).toBe(row.fetchUrl);
        expect(await result.response.text()).toBe('ok');
      }
    });
  }

  for (const row of REFUSED) {
    it(`refuses ${row.name}`, async () => {
      const { result, calls } = await fetchOnce(row);
      expect(result, row.name).toEqual({ ok: false, reason: 'off_allowlist' });
      expect(calls, row.name).toEqual([]);
      expect(leaked(result)).toBe(false);
    });
  }

  for (const row of IP_LITERALS) {
    it(`refuses IP literal ${row.name} even when that address is listed`, async () => {
      const { result, calls } = await fetchOnce({ ...row, allowlist: listed(row.url) });
      expect(result, row.name).toEqual({ ok: false, reason: 'off_allowlist' });
      expect(calls, row.name).toEqual([]);
      expect(leaked(result)).toBe(false);
      expect(JSON.stringify(result)).not.toContain('169.254.169.254');
    });
  }
});

interface RedirectCase {
  name: string;
  location: string;
  status?: number;
  follow: boolean;
  bearerOnNext?: boolean;
  method?: string;
  nextMethod?: string;
  nextBody?: string | null;
}

const REDIRECTS: RedirectCase[] = [
  {
    name: 'metadata address',
    location: 'https://169.254.169.254/latest/meta-data/',
    follow: false,
  },
  { name: 'decimal metadata', location: 'https://2852039166/', follow: false },
  { name: 'decimal loopback', location: 'https://2130706433/', follow: false },
  { name: 'octal loopback', location: 'https://0177.0.0.1/', follow: false },
  { name: 'hex loopback', location: 'https://0x7f000001/', follow: false },
  { name: 'ipv6 loopback', location: 'https://[::1]/', follow: false },
  { name: 'ipv4-mapped metadata', location: 'https://[::ffff:169.254.169.254]/', follow: false },
  { name: 'http metadata', location: 'http://169.254.169.254/latest/meta-data/', follow: false },
  {
    name: 'protocol-relative metadata',
    location: '//169.254.169.254/latest/meta-data/',
    follow: false,
  },
  { name: 'another host', location: 'https://evil.example/mcp', follow: false },
  { name: 'suffix host', location: 'https://wiki.example.com.evil.example/mcp', follow: false },
  {
    name: 'userinfo on the next hop',
    location: 'https://user:pass@wiki.example.com/next',
    follow: false,
  },
  {
    name: 'non-default port on the next hop',
    location: 'https://wiki.example.com:8443/next',
    follow: false,
  },
  {
    name: 'same host path, bearer kept',
    location: '/next',
    follow: true,
    bearerOnNext: true,
    method: 'POST',
    nextMethod: 'GET',
    nextBody: null,
  },
  {
    name: 'same host absolute url, bearer kept',
    location: 'https://wiki.example.com/next',
    follow: true,
    bearerOnNext: true,
  },
  {
    name: '307 on the same host keeps the post',
    location: '/next',
    status: 307,
    follow: true,
    bearerOnNext: true,
    method: 'POST',
    nextMethod: 'POST',
    nextBody: '{"n":1}',
  },
  {
    name: 'other allowlisted host, bearer stripped',
    location: 'https://notes.example.com/mcp',
    follow: true,
    bearerOnNext: false,
    method: 'POST',
    nextMethod: 'GET',
    nextBody: null,
  },
  {
    name: '307 to another allowlisted host strips the bearer and keeps the post',
    location: 'https://notes.example.com/mcp',
    status: 307,
    follow: true,
    bearerOnNext: false,
    method: 'POST',
    nextMethod: 'POST',
    nextBody: '{"n":1}',
  },
];

describe('pinnedFetch redirects', () => {
  for (const row of REDIRECTS) {
    it(`redirect: ${row.name}`, async () => {
      const calls: Seen[] = [];
      const status = row.status ?? 302;
      const result = await pinnedFetch(
        'https://wiki.example.com/mcp',
        {
          allowlist: ALLOW,
          token: TOKEN,
          method: row.method ?? 'POST',
          body: '{"n":1}',
          timeoutMs: 1000,
          maxBytes: 64,
        },
        async (input, init) => {
          calls.push(seenOf(input, init));
          if (calls.length === 1) {
            return new Response(null, { status, headers: { Location: row.location } });
          }
          return new Response('ok', { status: 200 });
        },
      );
      expect(calls[0]).toMatchObject({ redirect: 'manual', authorization: BEARER });
      expect(leaked(calls.map((call) => call.url))).toBe(false);
      if (!row.follow) {
        expect(result, row.name).toEqual({ ok: false, reason: 'off_allowlist' });
        expect(calls, row.name).toHaveLength(1);
        expect(leaked(result)).toBe(false);
        return;
      }
      expect(result.ok, row.name).toBe(true);
      expect(calls, row.name).toHaveLength(2);
      const next = calls[1];
      expect(next?.redirect).toBe('manual');
      expect(next?.authorization, row.name).toBe(row.bearerOnNext ? BEARER : null);
      expect(next?.url ?? '').not.toContain(TOKEN);
      expect(next?.body ?? '').not.toContain(TOKEN);
      if (!row.bearerOnNext) expect(JSON.stringify(next)).not.toContain(TOKEN);
      if (row.nextMethod) expect(next?.method).toBe(row.nextMethod);
      if (row.nextBody !== undefined) expect(next?.body).toBe(row.nextBody);
    });
  }

  it('follows three same-host redirects and stops before a fourth', async () => {
    const calls: Seen[] = [];
    const stopped = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 64 },
      async (input, init) => {
        calls.push(seenOf(input, init));
        return new Response(null, {
          status: 302,
          headers: { Location: `/r/${calls.length}` },
        });
      },
    );
    expect(stopped).toEqual({ ok: false, reason: 'redirect' });
    expect(calls).toHaveLength(4);
    expect(calls.every((call) => call.authorization === BEARER)).toBe(true);

    const followed: Seen[] = [];
    const ok = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 64 },
      async (input, init) => {
        followed.push(seenOf(input, init));
        if (followed.length < 4) {
          return new Response(null, {
            status: 302,
            headers: { Location: `/r/${followed.length}` },
          });
        }
        return new Response('done', { status: 200 });
      },
    );
    expect(ok.ok).toBe(true);
    expect(followed).toHaveLength(4);
    if (ok.ok) expect(await ok.response.text()).toBe('done');
  });

  it('sends the bearer again only when a later hop returns to the original host', async () => {
    const calls: Seen[] = [];
    const steps = ['https://notes.example.com/mcp', 'https://wiki.example.com/back'];
    const result = await pinnedFetch(
      'https://wiki.example.com/mcp',
      {
        allowlist: ALLOW,
        token: TOKEN,
        method: 'POST',
        body: '{"n":1}',
        timeoutMs: 1000,
        maxBytes: 64,
      },
      async (input, init) => {
        calls.push(seenOf(input, init));
        const location = steps[calls.length - 1];
        if (location) return new Response(null, { status: 302, headers: { Location: location } });
        return new Response('ok', { status: 200 });
      },
    );
    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.authorization)).toEqual([BEARER, null, BEARER]);
    expect(calls[1]?.url).toBe('https://notes.example.com/mcp');
    expect(JSON.stringify(calls[1])).not.toContain(TOKEN);
  });
});

describe('pinnedFetch limits', () => {
  it('cancels a body past the cap and does not return those bytes', async () => {
    let cancelled = false;
    const result = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 100 },
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(64));
              },
              cancel() {
                cancelled = true;
              },
            }),
          ),
        ),
    );
    expect(result).toEqual({ ok: false, reason: 'too_big' });
    expect(cancelled).toBe(true);
    expect(leaked(result)).toBe(false);
  });

  it('accepts a body at the cap and refuses one byte over it', async () => {
    const atCap = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 4 },
      async () => new Response('abcd', { status: 200, headers: { 'content-type': 'text/plain' } }),
    );
    expect(atCap.ok).toBe(true);
    if (atCap.ok) {
      expect(await atCap.response.text()).toBe('abcd');
      expect(atCap.response.headers.get('content-type')).toBe('text/plain');
    }
    const over = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 4 },
      async () => new Response('abcde', { status: 200 }),
    );
    expect(over).toEqual({ ok: false, reason: 'too_big' });
  });

  it('returns a 401 without buffering its body', async () => {
    let cancelled = false;
    const result = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 1000, maxBytes: 8 },
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(64));
              },
              cancel() {
                cancelled = true;
              },
            }),
            { status: 401 },
          ),
        ),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.status).toBe(401);
    expect(cancelled).toBe(true);
  });

  it('aborts when the timeout fires', async () => {
    const result = await pinnedFetch(
      'https://wiki.example.com/mcp',
      { allowlist: ALLOW, token: TOKEN, timeoutMs: 30, maxBytes: 64 },
      (_input, init) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(new Response('late', { status: 200 })), 400);
          const fail = () => {
            clearTimeout(timer);
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            reject(err);
          };
          if (init?.signal?.aborted) fail();
          else init?.signal?.addEventListener('abort', fail, { once: true });
        }),
    );
    expect(result).toEqual({ ok: false, reason: 'timeout' });
  });
});
