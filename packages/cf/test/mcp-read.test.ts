import { describe, expect, it } from 'vitest';
import { executeMcpRead } from '../src/connections/read.js';

const TOKEN = 'synthetic-token-never-shown-0123456789';
const PLAN = {
  ok: true as const,
  serverUrl: 'https://wiki.example.com/mcp',
  method: 'tools/call' as const,
  tool: 'search',
  source: 'case_studies' as const,
};

function rpcOk(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('executeMcpRead', () => {
  it('does not call fetch when the plan is refused', async () => {
    let calls = 0;
    const result = await executeMcpRead({
      plan: { ok: false, reason: 'That tool is not a read' },
      token: TOKEN,
      connectionName: 'Wiki',
      serverType: 'http',
      retrievedAt: 1,
      fetchImpl: async () => {
        calls += 1;
        return rpcOk({});
      },
    });
    expect(calls).toBe(0);
    expect(result).toEqual({ outcome: 'refused', reason: 'That tool is not a read' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('does not follow a redirect', async () => {
    const urls: string[] = [];
    const result = await executeMcpRead({
      plan: PLAN,
      token: TOKEN,
      connectionName: 'Wiki',
      serverType: 'http',
      retrievedAt: 1,
      fetchImpl: async (input) => {
        urls.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.example/mcp' },
        });
      },
    });
    expect(urls).toEqual(['https://wiki.example.com/mcp']);
    expect(result).toEqual({ outcome: 'failed', errorClass: 'off_allowlist' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('returns a read whose title, date, and url were not returned, and drops a token echo', async () => {
    const methods: string[] = [];
    const result = await executeMcpRead({
      plan: PLAN,
      token: TOKEN,
      connectionName: 'Wiki',
      serverType: 'http',
      retrievedAt: 1_700_000_000_000,
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { method?: string };
        methods.push(body.method ?? '');
        if (body.method === 'tools/call') {
          return rpcOk({
            content: [{ type: 'text', text: `a case study ${TOKEN}` }],
          });
        }
        return rpcOk({});
      },
    });
    expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
    expect(result).toEqual({ outcome: 'failed', errorClass: 'bad_response' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('keeps a read that names nothing and states the missing citation', async () => {
    const result = await executeMcpRead({
      plan: PLAN,
      token: TOKEN,
      connectionName: 'Wiki',
      serverType: 'http',
      retrievedAt: 1_700_000_000_000,
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { method?: string };
        if (body.method === 'tools/call') {
          return rpcOk({ content: [{ type: 'text', text: 'A public case study.' }] });
        }
        return rpcOk({});
      },
    });
    expect(result).toEqual({
      outcome: 'success',
      text: 'A public case study.',
      title: null,
      sourceDate: null,
      sourceUrl: null,
      missing: ['title', 'sourceDate', 'sourceUrl'],
      retrievedThrough: 'Wiki',
    });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
});
