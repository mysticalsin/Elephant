/**
 * The caps are exact. N is accepted and N+1 is rejected. The part cap is already
 * pinned by parse-docx-cap.test.ts; these pin the entry count and the total.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@vision/cf';
import { docxFixture } from '../src/knowledge/fixtures.js';
import { concat, deflatePayload } from './fixtures/docx-cap-fixtures.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const ENTRIES = 256;
const PART = 32 * 1024 * 1024;
const TOTAL = 64 * 1024 * 1024;
const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`;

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

function recordCount(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint16(findEocd(bytes) + 10, true);
}

/** Append copies of the first central-directory record until the directory has `total` entries. */
function withEntryCount(bytes: Uint8Array, total: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdAt = findEocd(bytes);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const count = view.getUint16(eocdAt + 10, true);
  const copies = total - count;
  if (copies < 0) throw new Error(`base already has ${count} entries`);
  const nameLen = view.getUint16(cdOffset + 28, true);
  const extraLen = view.getUint16(cdOffset + 30, true);
  const commentLen = view.getUint16(cdOffset + 32, true);
  const first = bytes.slice(cdOffset, cdOffset + 46 + nameLen + extraLen + commentLen);
  const extras = concat(Array.from({ length: copies }, () => first));
  const cdSize = eocdAt - cdOffset;
  const out = concat([
    bytes.slice(0, eocdAt),
    extras,
    eocd(count + copies, cdSize + extras.length, cdOffset),
  ]);
  if (recordCount(out) !== total) throw new Error(`count is ${recordCount(out)}`);
  return out;
}

function localHeader(name: string, compressed: number, uncompressed: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(8, 8, true);
  view.setUint32(18, compressed, true);
  view.setUint32(22, uncompressed, true);
  view.setUint16(26, nameBytes.length, true);
  out.set(nameBytes, 30);
  return out;
}

function centralHeader(
  name: string,
  compressed: number,
  uncompressed: number,
  localOffset: number,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(10, 8, true);
  view.setUint32(20, compressed, true);
  view.setUint32(24, uncompressed, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint32(42, localOffset, true);
  out.set(nameBytes, 46);
  return out;
}

/** Uncompressed size of every non-directory central-directory entry. */
function inflatedTotal(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdAt = findEocd(bytes);
  let at = view.getUint32(eocdAt + 16, true);
  let total = 0;
  while (at + 46 <= eocdAt && view.getUint32(at, true) === 0x02014b50) {
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    if (!name.endsWith('/')) total += view.getUint32(at + 24, true);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return total;
}

async function baseDocx(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', DOCUMENT_XML);
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

/** Honest deflate parts on top of the base document. Declared sizes are the measured inflate. */
async function withParts(sizes: readonly number[]): Promise<Uint8Array> {
  const base = await baseDocx();
  const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
  const eocdAt = findEocd(base);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const cdSize = view.getUint32(eocdAt + 12, true);
  const count = view.getUint16(eocdAt + 10, true);
  const locals: Uint8Array[] = [new Uint8Array(base.slice(0, cdOffset))];
  const central: Uint8Array[] = [new Uint8Array(base.slice(cdOffset, cdOffset + cdSize))];
  let offset = cdOffset;
  for (let i = 0; i < sizes.length; i++) {
    const { compressed, inflated } = deflatePayload(sizes[i]!);
    if (inflated !== sizes[i]) throw new Error(`part ${i} inflated to ${inflated}`);
    const header = localHeader(`word/media/p${i}.bin`, compressed.length, inflated);
    const payload = new Uint8Array(compressed.byteLength);
    payload.set(compressed);
    locals.push(header, payload);
    central.push(centralHeader(`word/media/p${i}.bin`, compressed.length, inflated, offset));
    offset += header.length + compressed.length;
  }
  const cd = concat(central);
  const out = concat([...locals, cd, eocd(count + sizes.length, cd.length, offset)]);
  return out;
}

describe('docx cap edges', () => {
  it('accepts a docx with exactly 256 central-directory entries', async () => {
    const bytes = withEntryCount(docxFixture(), ENTRIES);
    expect(recordCount(bytes)).toBe(ENTRIES);
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
  });

  it('rejects a docx with 257 central-directory entries', async () => {
    const bytes = withEntryCount(docxFixture(), ENTRIES + 1);
    expect(recordCount(bytes)).toBe(ENTRIES + 1);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  });

  it('accepts a docx whose inflated bytes are exactly the total cap', async () => {
    const base = await baseDocx();
    const rest = TOTAL - inflatedTotal(base) - PART;
    expect(rest).toBeGreaterThan(0);
    expect(rest).toBeLessThanOrEqual(PART);
    const bytes = await withParts([PART, rest]);
    expect(inflatedTotal(bytes)).toBe(TOTAL);
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
  }, 120_000);

  it('rejects a docx whose inflated bytes are one past the total cap', async () => {
    const base = await baseDocx();
    const rest = TOTAL - inflatedTotal(base) - PART + 1;
    expect(rest).toBeGreaterThan(0);
    expect(rest).toBeLessThanOrEqual(PART);
    const bytes = await withParts([PART, rest]);
    expect(inflatedTotal(bytes)).toBe(TOTAL + 1);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 120_000);
});
