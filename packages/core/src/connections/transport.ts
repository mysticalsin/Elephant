/** Cap for one test call, including every hop of that call. */
export const MCP_TEST_TIMEOUT_MS = 10_000;

/** The test reads at most this many bytes of a response. A larger body is a bad response. */
export const MCP_RESPONSE_MAX_BYTES = 256 * 1024;

/** How many tool names a test result may keep, and how long each name may be. */
export const MCP_TOOL_COUNT_MAX = 64;
export const MCP_TOOL_NAME_MAX = 128;

export type McpErrorClass =
  | 'unauthenticated'
  | 'permission'
  | 'timeout'
  | 'unreachable'
  | 'bad_response'
  | 'off_allowlist';

/** Keeps at most the cap, shortens each name, and drops a name that contains the bearer token. */
export function capToolNames(names: readonly string[], token: string): string[] {
  const kept: string[] = [];
  for (const name of names) {
    if (kept.length >= MCP_TOOL_COUNT_MAX) break;
    if (token !== '' && name.includes(token)) continue;
    kept.push(name.slice(0, MCP_TOOL_NAME_MAX));
  }
  return kept;
}

export interface McpProbe {
  serverUrl: string;
  token: string;
  allowlist: readonly string[];
}

export interface McpProbeSuccess {
  outcome: 'success';
  tools: string[];
  elapsedMs: number;
}

export interface McpProbeFailure {
  outcome: 'unauthenticated' | 'failed';
  errorClass: McpErrorClass;
  elapsedMs: number;
}

export type McpProbeResult = McpProbeSuccess | McpProbeFailure;

/**
 * Outbound MCP call. Core defines the port. The Cloudflare fetch adapter and the test fake live
 * outside this package, and this file does not call fetch.
 */
export interface McpTransport {
  probe(input: McpProbe): Promise<McpProbeResult>;
}
