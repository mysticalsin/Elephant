import {
  connectionAttribution,
  MCP_RESPONSE_MAX_BYTES,
  MCP_TEST_TIMEOUT_MS,
  type McpErrorClass,
} from '@vision/core';
import type { McpReadPlan } from '@vision/core/retrieval/mcp-read';

/**
 * Executes a planned MCP read. The caller passes fetch.
 * This file does not call the global fetch, so it does not open a second unpinned bearer path.
 * A direct SharePoint pull is not implemented here.
 */

const PROTOCOL = '2024-11-05';

export interface McpReadInput {
  plan: McpReadPlan;
  token: string;
  connectionName: string;
  serverType: string;
  retrievedAt: number;
  fetchImpl: typeof fetch;
}

export type McpReadOutcome =
  | { outcome: 'refused'; reason: string }
  | { outcome: 'failed'; errorClass: McpErrorClass }
  | {
      outcome: 'success';
      text: string;
      title: string | null;
      sourceDate: string | null;
      sourceUrl: string | null;
      missing: Array<'title' | 'sourceDate' | 'sourceUrl'>;
      retrievedThrough: string;
    };

interface RpcOk {
  ok: true;
  contentType: string;
  body: string;
}
interface RpcFail {
  ok: false;
  errorClass: McpErrorClass;
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

function carriesToken(value: string, token: string): boolean {
  return token !== '' && value.includes(token);
}

async function readCapped(response: Response): Promise<string | 'too_big'> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MCP_RESPONSE_MAX_BYTES) {
      await reader.cancel();
      return 'too_big';
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function rpcPayload(body: string, contentType: string): string | null {
  if (!contentType.includes('text/event-stream')) return body;
  return (
    body
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line !== '' && line !== '[DONE]')
      .at(-1) ?? null
  );
}

async function rpc(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  signal: AbortSignal,
  message: Record<string, unknown>,
): Promise<RpcOk | RpcFail> {
  const response = await fetchImpl(url, {
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'MCP-Protocol-Version': PROTOCOL,
    },
    body: JSON.stringify(message),
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    return { ok: false, errorClass: 'off_allowlist' };
  }
  if (response.status === 401) {
    await response.body?.cancel();
    return { ok: false, errorClass: 'unauthenticated' };
  }
  if (response.status === 403) {
    await response.body?.cancel();
    return { ok: false, errorClass: 'permission' };
  }
  const body = await readCapped(response);
  if (body === 'too_big' || carriesToken(body, token)) {
    return { ok: false, errorClass: 'bad_response' };
  }
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, errorClass: 'unreachable' };
  }
  return { ok: true, contentType: response.headers.get('content-type') ?? '', body };
}

function textOf(body: string, contentType: string): string | null {
  const payload = rpcPayload(body, contentType);
  if (!payload) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  const content = (parsed as { result?: { content?: unknown } } | null)?.result?.content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') return null;
    const text = (item as { text?: unknown }).text;
    if (typeof text !== 'string') return null;
    parts.push(text);
  }
  return parts.length === 0 ? null : parts.join('\n');
}

function citationOf(text: string): {
  title: string | null;
  sourceDate: string | null;
  sourceUrl: string | null;
} {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { title: null, sourceDate: null, sourceUrl: null };
    }
    const record = parsed as Record<string, unknown>;
    const asString = (key: string): string | null =>
      typeof record[key] === 'string' ? record[key] : null;
    const date = asString('sourceDate') ?? asString('date');
    const url = asString('sourceUrl') ?? asString('url');
    return { title: asString('title'), sourceDate: date, sourceUrl: url };
  } catch {
    return { title: null, sourceDate: null, sourceUrl: null };
  }
}

/** Runs the planned read. A refusal does not call fetch. A redirect is not followed. */
export async function executeMcpRead(input: McpReadInput): Promise<McpReadOutcome> {
  if (!input.plan.ok) return { outcome: 'refused', reason: input.plan.reason };
  const plan = input.plan;
  const signal = AbortSignal.timeout(MCP_TEST_TIMEOUT_MS);
  try {
    const opened = await rpc(input.fetchImpl, plan.serverUrl, input.token, signal, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'vision', version: '0.1.0' },
      },
    });
    if (!opened.ok) return { outcome: 'failed', errorClass: opened.errorClass };
    const noted = await rpc(input.fetchImpl, plan.serverUrl, input.token, signal, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    if (!noted.ok) return { outcome: 'failed', errorClass: noted.errorClass };
    const called = await rpc(input.fetchImpl, plan.serverUrl, input.token, signal, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: plan.tool, arguments: { source: plan.source } },
    });
    if (!called.ok) return { outcome: 'failed', errorClass: called.errorClass };
    const text = textOf(called.body, called.contentType);
    if (text === null || carriesToken(text, input.token)) {
      return { outcome: 'failed', errorClass: 'bad_response' };
    }
    const fields = citationOf(text);
    const citation = connectionAttribution({
      connectionName: input.connectionName,
      serverType: input.serverType,
      retrievedAt: input.retrievedAt,
      title: fields.title,
      sourceDate: fields.sourceDate,
      sourceUrl: fields.sourceUrl,
    });
    return {
      outcome: 'success',
      text,
      title: citation.title,
      sourceDate: citation.sourceDate,
      sourceUrl: citation.sourceUrl,
      missing: citation.missing,
      retrievedThrough: citation.retrievedThrough,
    };
  } catch (err) {
    return { outcome: 'failed', errorClass: isTimeout(err) ? 'timeout' : 'unreachable' };
  }
}
