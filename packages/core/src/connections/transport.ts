/** Cap for one test call, including every hop of that call. */
export const MCP_TEST_TIMEOUT_MS = 10_000;

/** The test reads at most this many bytes of a response. A larger body is a bad response. */
export const MCP_RESPONSE_MAX_BYTES = 256 * 1024;

export type McpErrorClass =
  'unauthenticated' | 'timeout' | 'unreachable' | 'bad_response' | 'off_allowlist';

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
