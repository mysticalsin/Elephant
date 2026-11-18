import { MCP_RESPONSE_MAX_BYTES } from '@vision/core';
import { describe, expect, it } from 'vitest';
import { FetchMcpTransport } from '../src/connections/transport.js';

const TOKEN = 'synthetic-token-never-shown-0123456789';
const ALLOWED = 'https://wiki.example.com/mcp';

function transport(fetchImpl: typeof fetch) {
  return new FetchMcpTransport(fetchImpl);
}

describe('FetchMcpTransport', () => {
  it('does not call fetch for a private or rejected address', async () => {
    let calls = 0;
    const mcp = transport(async () => {
      calls += 1;
      return new Response('{}', { status: 200 });
    });
    const result = await mcp.probe({
      serverUrl: 'https://127.0.0.1/mcp',
      token: TOKEN,
      allowlist: ['https://127.0.0.1'],
    });
    expect(calls).toBe(0);
    expect(result).toMatchObject({ outcome: 'failed', errorClass: 'off_allowlist', elapsedMs: 0 });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('does not follow a redirect to a host that is not allowlisted', async () => {
    const urls: string[] = [];
    const mcp = transport(async (input) => {
      urls.push(String(input));
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.example/mcp' },
      });
    });
    const result = await mcp.probe({
      serverUrl: ALLOWED,
      token: TOKEN,
      allowlist: ['https://wiki.example.com'],
    });
    expect(urls).toEqual([ALLOWED]);
    expect(result).toMatchObject({ outcome: 'failed', errorClass: 'off_allowlist' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(JSON.stringify(result)).not.toContain('evil.example');
  });

  it('maps a timeout and an oversized body without returning the token', async () => {
    const timed = transport(async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    });
    const timeout = await timed.probe({
      serverUrl: ALLOWED,
      token: TOKEN,
      allowlist: ['https://wiki.example.com'],
    });
    expect(timeout).toMatchObject({ outcome: 'failed', errorClass: 'timeout' });
    expect(JSON.stringify(timeout)).not.toContain(TOKEN);

    const oversized = transport(
      async () => new Response('x'.repeat(MCP_RESPONSE_MAX_BYTES + 1), { status: 200 }),
    );
    const tooBig = await oversized.probe({
      serverUrl: ALLOWED,
      token: TOKEN,
      allowlist: ['https://wiki.example.com'],
    });
    expect(tooBig).toMatchObject({ outcome: 'failed', errorClass: 'bad_response' });
    expect(JSON.stringify(tooBig)).not.toContain(TOKEN);
  });
});
