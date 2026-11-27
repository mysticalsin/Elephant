import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planMcpRead, type McpReadSubject } from './mcp-read.js';

const connected: McpReadSubject = {
  permission: 'read_only',
  clientFacingAllowed: false,
  status: 'connected',
  dataSources: ['case_studies'],
  serverUrl: 'https://wiki.example.com/mcp',
  allowlist: ['https://wiki.example.com'],
};

describe('planMcpRead', () => {
  it('refuses a tool that writes', () => {
    expect(planMcpRead(connected, { source: 'case_studies', tool: 'delete_page' })).toEqual({
      ok: false,
      reason: 'That tool is not a read',
    });
  });

  it('refuses a source the connection did not select', () => {
    expect(planMcpRead(connected, { source: 'recruitment', tool: 'search' })).toEqual({
      ok: false,
      reason: 'That data source is not selected',
    });
  });

  it('refuses a connection that is not connected', () => {
    expect(
      planMcpRead({ ...connected, status: 'disabled' }, { source: 'case_studies', tool: 'search' }),
    ).toEqual({ ok: false, reason: 'The connection is not connected' });
  });

  it('refuses client-facing use', () => {
    expect(
      planMcpRead(
        { ...connected, clientFacingAllowed: true },
        { source: 'case_studies', tool: 'search' },
      ),
    ).toEqual({ ok: false, reason: 'Client-facing is not available' });
  });

  it('plans a tools/call for a selected source and does not carry a token', () => {
    const plan = planMcpRead(connected, { source: 'case_studies', tool: 'search' });
    expect(plan).toEqual({
      ok: true,
      serverUrl: 'https://wiki.example.com/mcp',
      method: 'tools/call',
      tool: 'search',
      source: 'case_studies',
    });
    expect(plan).not.toHaveProperty('token');
  });

  it('refuses a host that is not allowlisted', () => {
    expect(
      planMcpRead({ ...connected, allowlist: [] }, { source: 'case_studies', tool: 'search' }),
    ).toEqual({ ok: false, reason: 'That host is not on the allowlist' });
  });

  it('does not call fetch', () => {
    const source = readFileSync(new URL('./mcp-read.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/@vision\/cf/);
  });
});
