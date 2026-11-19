import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@vision/cf';
import {
  DOCX_PART_CAP,
  deflatePayload,
  docxWithDataDescriptor,
  docxWithZip64Extra,
} from '../../test/fixtures/docx-cap-fixtures.js';
import { docxFixture } from './fixtures.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const ENTRY_CAP = 32 * 1024 * 1024;
const TOTAL_CAP = 64 * 1024 * 1024;
const ENTRY_SLACK = 64 * 1024;
const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function findEocd(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.byteLength - (22 + 0xffff));
  for (let i = bytes.byteLength - 22; i >= start; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) return i;
  }
  throw new Error('zip has no central directory');
}

function localHeader(name: string, method: number, size: number, uncompressed: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(8, method, true);
  view.setUint32(18, size, true);
  view.setUint32(22, uncompressed, true);
  view.setUint16(26, nameBytes.length, true);
  out.set(nameBytes, 30);
  return out;
}

function centralHeader(
  name: string,
  method: number,
  size: number,
  uncompressed: number,
  localOffset: number,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(10, method, true);
  view.setUint32(20, size, true);
  view.setUint32(24, uncompressed, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint32(42, localOffset, true);
  out.set(nameBytes, 46);
  return out;
}

function eocd(entries: number, cdSize: number, cdOffset: number): Uint8Array {
  const out = new Uint8Array(22);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, entries, true);
  view.setUint16(10, entries, true);
  view.setUint32(12, cdSize, true);
  view.setUint32(16, cdOffset, true);
  return out;
}

/** Local headers only. An entry hidden inside a stored payload is not counted. */
function localEntryCount(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let entries = 0;
  while (offset + 30 <= bytes.byteLength) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const compressed = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const next = offset + 30 + nameLen + extraLen + compressed;
    if (next <= offset || next > bytes.byteLength) break;
    entries += 1;
    offset = next;
  }
  return entries;
}

/**
 * A readable DOCX plus deflate entries that exist only in the central directory.
 * Each payload is wrapped in a local header stored inside `pad.bin`, so a scan of
 * local headers never sees it. The central directory claims 1024 uncompressed bytes.
 */
async function docxWithHiddenDeflate(payloads: readonly Uint8Array[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', DOCUMENT_XML);
  const base = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
  const eocdAt = findEocd(base);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const cdSize = view.getUint32(eocdAt + 12, true);
  const count = view.getUint16(eocdAt + 10, true);
  const locals = base.slice(0, cdOffset);
  const oldCd = base.slice(cdOffset, cdOffset + cdSize);

  const embedded: Uint8Array[] = [];
  const embedAt: number[] = [];
  let cursor = 0;
  for (let i = 0; i < payloads.length; i++) {
    const header = localHeader(`word/media/b${i}.bin`, 8, payloads[i]!.length, 1024);
    embedAt.push(cursor);
    embedded.push(header, payloads[i]!);
    cursor += header.length + payloads[i]!.length;
  }
  const payload = concat(embedded);
  const padHeader = localHeader('pad.bin', 0, payload.length, payload.length);
  const padOffset = locals.length;
  const central = payloads.map((part, i) =>
    centralHeader(
      `word/media/b${i}.bin`,
      8,
      part.length,
      1024,
      padOffset + padHeader.length + embedAt[i]!,
    ),
  );
  const cd = concat([
    oldCd,
    centralHeader('pad.bin', 0, payload.length, payload.length, padOffset),
    ...central,
  ]);
  return concat([
    locals,
    padHeader,
    payload,
    cd,
    eocd(count + 1 + payloads.length, cd.length, locals.length + padHeader.length + payload.length),
  ]);
}

/** Copies of the first central-directory record, appended after the real directory. */
function extraCentralEntries(bytes: Uint8Array, copies: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdAt = findEocd(bytes);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const count = view.getUint16(eocdAt + 10, true);
  const nameLen = view.getUint16(cdOffset + 28, true);
  const extraLen = view.getUint16(cdOffset + 30, true);
  const commentLen = view.getUint16(cdOffset + 32, true);
  const first = bytes.slice(cdOffset, cdOffset + 46 + nameLen + extraLen + commentLen);
  const extras = concat(Array.from({ length: copies }, () => first));
  const cdSize = eocdAt - cdOffset;
  return concat([
    bytes.slice(0, eocdAt),
    extras,
    eocd(count + copies, cdSize + extras.length, cdOffset),
  ]);
}

function deflateZeros(size: number): Uint8Array {
  return deflateRawSync(new Uint8Array(size));
}

async function captureError(run: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
  };
  try {
    await run();
  } finally {
    console.error = original;
  }
  return lines.join('\n');
}

async function inflatedBytesOf(run: () => Promise<void>): Promise<number> {
  let inflated = 0;
  const scope = globalThis as typeof globalThis & {
    DecompressionStream: new (format: string) => {
      writable: WritableStream<Uint8Array>;
      readable: ReadableStream<Uint8Array>;
    };
  };
  const real = scope.DecompressionStream;
  function Counting(this: unknown, format: string) {
    if (new.target === undefined) throw new TypeError('DecompressionStream');
    const stream = new real(format);
    const source = stream.readable.getReader();
    const readable = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await source.read();
        if (next.done) {
          controller.close();
          return;
        }
        inflated += next.value.byteLength;
        controller.enqueue(next.value);
      },
      cancel(reason) {
        return source.cancel(reason);
      },
    });
    return { writable: stream.writable, readable };
  }
  scope.DecompressionStream = Counting as unknown as typeof real;
  try {
    await run();
  } finally {
    scope.DecompressionStream = real;
  }
  return inflated;
}

describe('docx central directory caps', () => {
  it('reads a normal docx', async () => {
    expect(await parseDocument(docxFixture(), DOCX)).toContain(PHRASE);
  });

  it('rejects a docx whose central directory lists too many entries', async () => {
    const bytes = extraCentralEntries(docxFixture(), 300);
    expect(localEntryCount(bytes)).toBeLessThanOrEqual(64);
    expect(bytes.byteLength).toBeLessThan(1024 * 1024);
    const log = await captureError(async () => {
      await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
    });
    expect(log).toContain('"event":"knowledge.docx_inflate_cap"');
    expect(log).toContain('"reason":"entries"');
  });

  it('rejects a high-ratio central-directory entry while it is still inflating', async () => {
    const plain = ENTRY_CAP + 1024 * 1024;
    const compressed = deflateZeros(plain);
    expect(plain / compressed.byteLength).toBeGreaterThan(100);
    expect(compressed.byteLength).toBeLessThan(256 * 1024);
    const bytes = await docxWithHiddenDeflate([compressed]);
    expect(localEntryCount(bytes)).toBeLessThanOrEqual(64);
    const log = await captureError(async () => {
      const inflated = await inflatedBytesOf(async () => {
        await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
      });
      expect(inflated).toBeGreaterThan(ENTRY_CAP);
      expect(inflated).toBeLessThanOrEqual(ENTRY_CAP + ENTRY_SLACK);
      expect(inflated).toBeLessThan(plain);
    });
    expect(log).toContain('"event":"knowledge.docx_inflate_cap"');
    expect(log).toContain('"reason":"entry"');
  }, 20_000);

  it('rejects a central directory whose entries together pass the total cap', async () => {
    const part = 24 * 1024 * 1024;
    const payloads = [deflateZeros(part), deflateZeros(part), deflateZeros(part)];
    for (const payload of payloads) expect(part / payload.byteLength).toBeGreaterThan(100);
    const bytes = await docxWithHiddenDeflate(payloads);
    expect(localEntryCount(bytes)).toBeLessThanOrEqual(64);
    const log = await captureError(async () => {
      const inflated = await inflatedBytesOf(async () => {
        await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
      });
      // Stored parts ahead of the bombs count toward the cap, so the deflate output
      // stops just short of the cap rather than one byte past it.
      expect(inflated).toBeGreaterThan(TOTAL_CAP - 1024 * 1024);
      expect(inflated).toBeLessThanOrEqual(TOTAL_CAP + ENTRY_SLACK);
      expect(inflated).toBeLessThan(part * payloads.length);
    });
    expect(log).toContain('"event":"knowledge.docx_inflate_cap"');
    expect(log).toContain('"reason":"total"');
  }, 20_000);

  it('accepts a data-descriptor docx just under the part cap', async () => {
    const { compressed, inflated, crc } = deflatePayload(DOCX_PART_CAP);
    expect(inflated).toBe(DOCX_PART_CAP);
    const bytes = await docxWithDataDescriptor(compressed, inflated, crc);
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
  }, 60_000);

  it('rejects a data-descriptor docx just over the part cap', async () => {
    const { compressed, inflated, crc } = deflatePayload(DOCX_PART_CAP + 1);
    expect(inflated).toBe(DOCX_PART_CAP + 1);
    const bytes = await docxWithDataDescriptor(compressed, inflated, crc);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 60_000);

  it('accepts a zip64-extra docx just under the part cap', async () => {
    const { compressed, inflated } = deflatePayload(DOCX_PART_CAP);
    expect(inflated).toBe(DOCX_PART_CAP);
    const bytes = await docxWithZip64Extra(compressed, inflated);
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
  }, 60_000);

  it('rejects a zip64-extra docx just over the part cap', async () => {
    const { compressed, inflated } = deflatePayload(DOCX_PART_CAP + 1);
    expect(inflated).toBe(DOCX_PART_CAP + 1);
    const bytes = await docxWithZip64Extra(compressed, inflated);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 60_000);

  it('rejects a data-descriptor docx whose central directory lies low, mid-stream', async () => {
    const plain = DOCX_PART_CAP + 1024 * 1024;
    const compressed = deflateZeros(plain);
    const inflated = plain;
    expect(plain / compressed.byteLength).toBeGreaterThan(100);
    const bytes = await docxWithDataDescriptor(compressed, inflated, 0, 1024);
    const seen = await inflatedBytesOf(async () => {
      await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
    });
    expect(seen).toBeGreaterThan(DOCX_PART_CAP);
    expect(seen).toBeLessThanOrEqual(DOCX_PART_CAP + ENTRY_SLACK);
    expect(seen).toBeLessThan(plain);
  }, 60_000);
});
