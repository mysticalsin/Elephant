/**
 * Synthetic DOCX packages for the cap tests. Sizes are the bytes deflate actually
 * returns, then written into the zip. Nothing here is product code.
 */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import JSZip from 'jszip';

const PHRASE = 'Northwind keeps the regional proposal';
const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`;

export const DOCX_PART_CAP = 32 * 1024 * 1024;

export function concat(parts: Uint8Array[]): Uint8Array {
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

function u16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function u32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

/**
 * Deflate of `size` bytes. Every other byte is from a xorshift, so the ratio stays under 100
 * and the compressed file stays under the 25 MiB upload. The inflated length is measured.
 */
export function deflatePayload(size: number): {
  compressed: Uint8Array;
  inflated: number;
  crc: number;
} {
  const plain = new Uint8Array(size);
  let state = 0x9e3779b9;
  for (let i = 0; i < size; i++) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    plain[i] = i % 2 === 0 ? 0 : (state >>> 16) & 0xff;
  }
  const compressed = deflateRawSync(plain);
  const inflated = inflateRawSync(compressed).length;
  if (inflated !== size) throw new Error(`deflate expanded to ${inflated}, not ${size}`);
  if (size / compressed.length > 100) {
    throw new Error(`ratio ${size / compressed.length} is over 100`);
  }
  return { compressed, inflated, crc: crc32(plain) };
}

function localHeader(
  name: string,
  method: number,
  compressed: number,
  uncompressed: number,
  flags: number,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x04034b50);
  u16(view, 4, 20);
  u16(view, 6, flags);
  u16(view, 8, method);
  u32(view, 18, compressed);
  u32(view, 22, uncompressed);
  u16(view, 26, nameBytes.length);
  out.set(nameBytes, 30);
  return out;
}

function centralHeader(
  name: string,
  method: number,
  compressed: number,
  uncompressed: number,
  localOffset: number,
  flags: number,
  extra: Uint8Array,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(46 + nameBytes.length + extra.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x02014b50);
  u16(view, 4, 45);
  u16(view, 6, 20);
  u16(view, 8, flags);
  u16(view, 10, method);
  u32(view, 20, compressed);
  u32(view, 24, uncompressed);
  u16(view, 28, nameBytes.length);
  u16(view, 30, extra.length);
  u32(view, 42, localOffset);
  out.set(nameBytes, 46);
  out.set(extra, 46 + nameBytes.length);
  return out;
}

function eocd(entries: number, cdSize: number, cdOffset: number): Uint8Array {
  const out = new Uint8Array(22);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, entries);
  u16(view, 10, entries);
  u32(view, 12, cdSize);
  u32(view, 16, cdOffset);
  return out;
}

function dataDescriptor(compressed: Uint8Array, inflated: number, crc: number): Uint8Array {
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x08074b50);
  u32(view, 4, crc);
  u32(view, 8, compressed.length);
  u32(view, 12, inflated);
  return out;
}

/** ZIP64 extra with the real sizes. The 32-bit fields stay the real sizes, not 0xFFFFFFFF. */
function zip64SizeExtra(compressed: number, inflated: number): Uint8Array {
  if (compressed === 0xffffffff || inflated === 0xffffffff) {
    throw new Error('this fixture must not use the 32-bit sentinel');
  }
  const out = new Uint8Array(20);
  const view = new DataView(out.buffer);
  u16(view, 0, 0x0001);
  u16(view, 2, 16);
  view.setUint32(4, inflated, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, compressed, true);
  view.setUint32(16, 0, true);
  return out;
}

async function baseDocx(): Promise<{ locals: Uint8Array; oldCd: Uint8Array; count: number }> {
  const zip = new JSZip();
  zip.file('word/document.xml', DOCUMENT_XML);
  const base = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
  const eocdAt = findEocd(base);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const cdSize = view.getUint32(eocdAt + 12, true);
  const count = view.getUint16(eocdAt + 10, true);
  return {
    locals: base.slice(0, cdOffset),
    oldCd: base.slice(cdOffset, cdOffset + cdSize),
    count,
  };
}

/**
 * Bit 3 is set and the local header sizes are 0. The data descriptor and the central
 * directory carry `compressed` / `inflated`, unless `declaredUncompressed` overrides the
 * central-directory uncompressed size.
 */
export async function docxWithDataDescriptor(
  compressed: Uint8Array,
  inflated: number,
  crc: number,
  declaredUncompressed = inflated,
): Promise<Uint8Array> {
  const { locals, oldCd, count } = await baseDocx();
  const name = 'word/media/b0.bin';
  const header = localHeader(name, 8, 0, 0, 0x08);
  const descriptor = dataDescriptor(compressed, inflated, crc);
  const offset = locals.length;
  const central = centralHeader(
    name,
    8,
    compressed.length,
    declaredUncompressed,
    offset,
    0x08,
    new Uint8Array(),
  );
  const cd = concat([oldCd, central]);
  return concat([
    locals,
    header,
    compressed,
    descriptor,
    cd,
    eocd(count + 1, cd.length, offset + header.length + compressed.length + descriptor.length),
  ]);
}

/**
 * Central-directory ZIP64 extra holds the sizes. The 32-bit size fields hold the same
 * values and are not 0xFFFFFFFF.
 */
export async function docxWithZip64Extra(
  compressed: Uint8Array,
  inflated: number,
): Promise<Uint8Array> {
  const { locals, oldCd, count } = await baseDocx();
  const name = 'word/media/b0.bin';
  const header = localHeader(name, 8, compressed.length, inflated, 0);
  const offset = locals.length;
  const central = centralHeader(
    name,
    8,
    compressed.length,
    inflated,
    offset,
    0,
    zip64SizeExtra(compressed.length, inflated),
  );
  const cd = concat([oldCd, central]);
  const bytes = concat([
    locals,
    header,
    compressed,
    cd,
    eocd(count + 1, cd.length, offset + header.length + compressed.length),
  ]);
  assertZip64NotSentinel(bytes);
  return bytes;
}

function assertZip64NotSentinel(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdAt = findEocd(bytes);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  let at = cdOffset;
  const end = eocdAt;
  let saw = false;
  while (at + 46 <= end && view.getUint32(at, true) === 0x02014b50) {
    const extraLen = view.getUint16(at + 30, true);
    const nameLen = view.getUint16(at + 28, true);
    const commentLen = view.getUint16(at + 32, true);
    if (extraLen >= 4) {
      const extraAt = at + 46 + nameLen;
      if (view.getUint16(extraAt, true) === 0x0001) {
        saw = true;
        if (view.getUint32(at + 20, true) === 0xffffffff) throw new Error('compressed sentinel');
        if (view.getUint32(at + 24, true) === 0xffffffff) throw new Error('uncompressed sentinel');
      }
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  if (!saw) throw new Error('zip64 extra missing');
}
