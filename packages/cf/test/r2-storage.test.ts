import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { DeferredWorkflow, R2Storage } from '../src/index.js';

const storage = new R2Storage(env.BUCKET);
const enc = new TextEncoder();
const dec = new TextDecoder();

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

beforeEach(async () => {
  const { objects } = await env.BUCKET.list();
  if (objects.length > 0) await env.BUCKET.delete(objects.map((o) => o.key));
});

describe('R2Storage objects', () => {
  it('puts and gets bytes, text and streams with their content type', async () => {
    await storage.put('a/text.txt', 'hello', { contentType: 'text/plain' });
    await storage.put('a/bytes.bin', enc.encode('abc'), {
      contentType: 'application/octet-stream',
    });
    const got = await storage.get('a/text.txt');
    expect(got).toMatchObject({ size: 5, contentType: 'text/plain' });
    expect(got?.etag).toBeTruthy();
    expect(await drain(got!.body)).toBe('hello');
    expect(got?.range).toBeUndefined();
    expect(dec.decode(await (await env.BUCKET.get('a/bytes.bin'))!.bytes())).toBe('abc');
  });

  it('puts a stream of known size', async () => {
    await storage.put('s/ok.bin', streamOf('ab', 'cde'), { contentType: 'text/plain', size: 5 });
    expect(await storage.get('s/ok.bin')).toMatchObject({ size: 5, contentType: 'text/plain' });
    expect(await drain((await storage.get('s/ok.bin'))!.body)).toBe('abcde');
  });

  it('returns null for a missing key', async () => {
    expect(await storage.get('nope')).toBeNull();
    expect(await storage.head('nope')).toBeNull();
  });

  it('heads an object without a body', async () => {
    await storage.put('h.mp4', 'xyz', { contentType: 'video/mp4' });
    expect(await storage.head('h.mp4')).toMatchObject({ size: 3, contentType: 'video/mp4' });
  });

  it('reads byte ranges and reports what it served', async () => {
    await storage.put('r.txt', '0123456789', { contentType: 'text/plain' });
    const mid = await storage.get('r.txt', { range: { offset: 2, length: 4 } });
    expect(await drain(mid!.body)).toBe('2345');
    expect(mid).toMatchObject({ size: 10, range: { offset: 2, length: 4 } });

    const tail = await storage.get('r.txt', { range: { offset: 7 } });
    expect(await drain(tail!.body)).toBe('789');
    expect(tail?.range).toEqual({ offset: 7, length: 3 });

    const suffix = await storage.get('r.txt', { range: { suffix: 2 } });
    expect(await drain(suffix!.body)).toBe('89');
    expect(suffix?.range).toEqual({ offset: 8, length: 2 });
  });

  it('deletes one key and tolerates a missing one', async () => {
    await storage.put('d.txt', 'x', { contentType: 'text/plain' });
    await storage.delete('d.txt');
    await storage.delete('d.txt');
    expect(await storage.head('d.txt')).toBeNull();
  });

  it('lists by prefix in key order', async () => {
    await storage.put('p/b', 'bb', { contentType: 'text/plain' });
    await storage.put('p/a', 'a', { contentType: 'text/plain' });
    await storage.put('q/c', 'c', { contentType: 'text/plain' });
    expect(await storage.list('p/')).toEqual([
      { key: 'p/a', size: 1 },
      { key: 'p/b', size: 2 },
    ]);
    expect(await storage.list('zzz/')).toEqual([]);
  });

  it('lists and deletes past one page (1000 keys)', async () => {
    const keys = Array.from({ length: 1005 }, (_, i) => `many/${String(i).padStart(4, '0')}`);
    for (let i = 0; i < keys.length; i += 100) {
      await Promise.all(
        keys.slice(i, i + 100).map((k) => storage.put(k, 'x', { contentType: 'text/plain' })),
      );
    }
    await storage.put('keep/me', 'x', { contentType: 'text/plain' });
    expect(await storage.list('many/')).toHaveLength(1005);
    await storage.deletePrefix('many/');
    expect(await storage.list('many/')).toEqual([]);
    expect(await storage.head('keep/me')).not.toBeNull();
  }, 60_000);
});

// R2 requires every part but the last to be at least 5 MiB.
const MIN_PART = 5 * 1024 * 1024;
const bigPart = (fill: string) => new Uint8Array(MIN_PART).fill(fill.charCodeAt(0));

describe('R2Storage multipart', () => {
  it('assembles parts from bytes and from sized streams, in part order', async () => {
    const id = await storage.createMultipart('m/file.bin', 'video/mp4');
    const p2 = await storage.uploadPart('m/file.bin', id, 2, enc.encode('WORLD'));
    const p1 = await storage.uploadPart(
      'm/file.bin',
      id,
      1,
      streamOf('a'.repeat(MIN_PART - 1), 'b'),
      {
        size: MIN_PART,
      },
    );
    expect(p1.etag).toBeTruthy();
    await storage.completeMultipart('m/file.bin', id, [
      { partNumber: 1, etag: p1.etag },
      { partNumber: 2, etag: p2.etag },
    ]);
    const got = await storage.get('m/file.bin');
    expect(got?.contentType).toBe('video/mp4');
    expect(got?.size).toBe(MIN_PART + 5);
    const text = await drain(got!.body);
    expect(text.slice(0, 3)).toBe('aaa');
    expect(text.slice(MIN_PART - 2)).toBe('abWORLD');
  });

  it('replaces a re-sent part', async () => {
    const id = await storage.createMultipart('m/re.bin', 'application/octet-stream');
    await storage.uploadPart('m/re.bin', id, 1, bigPart('o'));
    const fresh = await storage.uploadPart('m/re.bin', id, 1, bigPart('n'));
    await storage.completeMultipart('m/re.bin', id, [{ partNumber: 1, etag: fresh.etag }]);
    expect((await drain((await storage.get('m/re.bin'))!.body)).slice(0, 3)).toBe('nnn');
  });

  it('abort discards the upload', async () => {
    const id = await storage.createMultipart('m/abort.bin', 'application/octet-stream');
    const part = await storage.uploadPart('m/abort.bin', id, 1, enc.encode('x'));
    await storage.abortMultipart('m/abort.bin', id);
    await expect(
      storage.completeMultipart('m/abort.bin', id, [{ partNumber: 1, etag: part.etag }]),
    ).rejects.toThrow();
    expect(await storage.head('m/abort.bin')).toBeNull();
  });
});

describe('DeferredWorkflow', () => {
  it('returns a synthetic id and does nothing else', async () => {
    const workflow = new DeferredWorkflow();
    const a = await workflow.start('01ARYZ6S41TSV4RRFFQ69G5FAV');
    expect(a).toBe('deferred-01ARYZ6S41TSV4RRFFQ69G5FAV');
  });
});
