import { describe, expect, it, vi } from 'vitest';
import { uploadDocument } from './document-upload';

describe('uploadDocument', () => {
  it('sends two parts and completes without putting the whole file in one body', async () => {
    const calls: { url: string; method: string; size: number }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body;
      const size = body instanceof Blob ? body.size : 0;
      calls.push({ url, method, size });
      if (method === 'POST' && url === '/api/documents') {
        return Response.json({
          documentId: 'doc1',
          partSize: 4,
          partCount: 2,
          directUpload: true,
          partUrls: { '1': 'https://r2.example/1', '2': 'https://r2.example/2' },
        });
      }
      if (method === 'PUT' && url.startsWith('https://r2.example/')) {
        return new Response(null, { status: 200, headers: { etag: `"part-${url.slice(-1)}"` } });
      }
      if (method === 'POST' && url.endsWith('/complete')) {
        const sent = JSON.parse(String(init?.body)) as { parts: { partNumber: number }[] };
        expect(sent.parts.map((part) => part.partNumber)).toEqual([1, 2]);
        return Response.json({
          id: 'doc1',
          share: { id: 'share1', url: 'https://vision.example/files/tok', accessMode: 'public' },
        });
      }
      return Response.json({ error: { code: 'not_found', message: url } }, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const file = new File([new Uint8Array([1, 2, 3, 4, 5])], 'notes.pdf', {
      type: 'application/pdf',
    });
    const result = await uploadDocument({
      file,
      access: 'public',
      expiry: { kind: 'days', days: 7 },
      fetch: fetchMock,
    });
    expect(result.share?.url).toContain('/files/');
    const puts = calls.filter((call) => call.method === 'PUT');
    expect(puts.map((call) => call.size).sort((a, b) => b - a)).toEqual([4, 1]);
    expect(puts.every((call) => call.url.startsWith('https://r2.example/'))).toBe(true);
    expect(calls.some((call) => call.method === 'POST' && call.size > 5)).toBe(false);
    vi.unstubAllGlobals();
  });
});
