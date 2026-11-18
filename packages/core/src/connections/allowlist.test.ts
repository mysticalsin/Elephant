import { describe, expect, it } from 'vitest';
import { checkAllowlistOrigin, checkServerUrl } from './allowlist.js';

const okOrigin = (input: string, origin: string) => {
  const result = checkAllowlistOrigin(input);
  expect(result.ok, input).toBe(true);
  if (result.ok) expect(result.origin).toBe(origin);
};

const badOrigin = (input: string) => {
  expect(checkAllowlistOrigin(input).ok, input).toBe(false);
};

describe('allowlist origin', () => {
  it('accepts an https origin and lowercases the host, dropping the default port', () => {
    okOrigin('https://wiki.example.com', 'https://wiki.example.com');
    okOrigin('https://Wiki.Example.com:443', 'https://wiki.example.com');
    okOrigin('https://wiki.example.com:8443', 'https://wiki.example.com:8443');
    okOrigin('https://wiki.example.com/', 'https://wiki.example.com');
  });

  it('rejects http, a path, userinfo, IP literals, and private, loopback, and link-local addresses', () => {
    for (const input of [
      'http://wiki.example.com',
      'https://wiki.example.com/mcp',
      'https://user:pass@wiki.example.com',
      'https://wiki.example.com/mcp?q=1',
      'https://127.0.0.1',
      'https://127.0.0.1:8443',
      'https://10.1.2.3',
      'https://192.168.0.5',
      'https://172.16.0.1',
      'https://172.31.255.255',
      'https://169.254.169.254',
      'https://0.0.0.0',
      'https://8.8.8.8',
      'https://[::1]',
      'https://[::]',
      'https://[fe80::1]',
      'https://[fc00::1]',
      'https://[::ffff:127.0.0.1]',
      'https://localhost',
      'https://localhost.localdomain',
      'https://metadata.google.internal',
      'not a url',
      'https://wiki.example.com#frag',
    ]) {
      badOrigin(input);
    }
  });
});

describe('server URL against the allowlist', () => {
  const list = ['https://wiki.example.com'];

  it('accepts an https URL whose origin is on the list', () => {
    const result = checkServerUrl('https://wiki.example.com/mcp', list);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.origin).toBe('https://wiki.example.com');
      expect(result.url).toBe('https://wiki.example.com/mcp');
    }
  });

  it('rejects an empty list, a different origin, userinfo, and a private host', () => {
    expect(checkServerUrl('https://wiki.example.com/mcp', []).ok).toBe(false);
    expect(checkServerUrl('https://other.example.com/mcp', list).ok).toBe(false);
    expect(checkServerUrl('https://user:secret@wiki.example.com/mcp', list).ok).toBe(false);
    expect(checkServerUrl('http://wiki.example.com/mcp', list).ok).toBe(false);
    expect(checkServerUrl('https://127.0.0.1/mcp', ['https://127.0.0.1']).ok).toBe(false);
    expect(checkServerUrl('https://10.0.0.8/mcp', ['https://10.0.0.8']).ok).toBe(false);
  });
});
