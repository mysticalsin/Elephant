import { checkServerUrl } from '../connections/allowlist.js';
import { DATA_SOURCES, type DataSource } from '../connections/permissions.js';

/**
 * Plans a read from an MCP connection (A-17, bid slice 8).
 * A direct SharePoint pull is not planned here. This module does not call fetch.
 */

const READ_TOOL = /^(search|list|get|read)([_./:-].*)?$/i;
const WRITE_TOOL = /write|create|update|delete|remove|publish|send|draft|put|post/i;

export interface McpReadSubject {
  permission: string;
  clientFacingAllowed: boolean;
  status: string;
  dataSources: readonly string[];
  serverUrl: string;
  allowlist: readonly string[];
}

export interface McpReadRequest {
  source: string;
  tool: string;
}

export interface McpReadCall {
  ok: true;
  serverUrl: string;
  method: 'tools/call';
  tool: string;
  source: DataSource;
}

export interface McpReadRefusal {
  ok: false;
  reason: string;
}

export type McpReadPlan = McpReadCall | McpReadRefusal;

function isDataSource(value: string): value is DataSource {
  return (DATA_SOURCES as readonly string[]).includes(value);
}

/** A read is allowed only for a connected, read-only connection and a selected source. */
export function planMcpRead(subject: McpReadSubject, request: McpReadRequest): McpReadPlan {
  if (subject.permission !== 'read_only') {
    return { ok: false, reason: 'Permission is read-only' };
  }
  if (subject.clientFacingAllowed) {
    return { ok: false, reason: 'Client-facing is not available' };
  }
  if (subject.status !== 'connected') {
    return { ok: false, reason: 'The connection is not connected' };
  }
  if (!isDataSource(request.source)) {
    return { ok: false, reason: 'That data source is not available' };
  }
  if (!subject.dataSources.includes(request.source)) {
    return { ok: false, reason: 'That data source is not selected' };
  }
  const tool = request.tool.trim();
  if (tool === '' || WRITE_TOOL.test(tool) || !READ_TOOL.test(tool)) {
    return { ok: false, reason: 'That tool is not a read' };
  }
  const gate = checkServerUrl(subject.serverUrl, subject.allowlist);
  if (!gate.ok) return { ok: false, reason: gate.message };
  return {
    ok: true,
    serverUrl: gate.url,
    method: 'tools/call',
    tool,
    source: request.source,
  };
}
