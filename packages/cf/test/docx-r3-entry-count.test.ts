/**
 * R3-1. The pre-load count must see the directory JSZip reads. One record that
 * spans the end record hides every record after it. A disk number of 0xFFFF
 * sends JSZip to a ZIP64 directory. A ZIP64 locator does the same. Neither may
 * call ZipEntries.load.
 */
import { createCipheriv, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { docxZipEntryLoads, parseDocument } from '@vision/cf';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function u16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function u32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

const docXml = new TextEncoder().encode(
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
);

function local(name: string, data: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + nameBytes.length + data.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x04034b50);
  u16(view, 4, 20);
  u32(view, 18, data.length);
  u32(view, 22, data.length);
  u16(view, 26, nameBytes.length);
  out.set(nameBytes, 30);
  out.set(data, 30 + nameBytes.length);
  return out;
}

function central(name: string, dataLen: number, offset: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x02014b50);
  u16(view, 4, 20);
  u16(view, 6, 20);
  u32(view, 20, dataLen);
  u32(view, 24, dataLen);
  u16(view, 28, nameBytes.length);
  u32(view, 42, offset);
  out.set(nameBytes, 46);
  return out;
}

/**
 * The end record sits inside the first central-directory record. 256 further
 * records follow it, so the file holds 257 central-directory signatures.
 * JSZip does not stop at the end record.
 */
function docxPastEndRecord(): Uint8Array {
  const body = local('word/document.xml', docXml);
  const tail = central('word/document.xml', docXml.length, 0);
  const nameLen = 22;
  const first = new Uint8Array(46 + nameLen);
  const view = new DataView(first.buffer);
  u32(view, 0, 0x02014b50);
  u16(view, 4, 20);
  u16(view, 6, 20);
  u32(view, 20, docXml.length);
  u32(view, 24, docXml.length);
  u16(view, 28, nameLen);
  u32(view, 42, 0);
  const eocd = new DataView(first.buffer, 46, 22);
  u32(eocd, 0, 0x06054b50);
  u16(eocd, 8, 1);
  u16(eocd, 10, 1);
  u32(eocd, 12, 46);
  u32(eocd, 16, body.length);
  const records: Uint8Array[] = [first];
  for (let i = 0; i < 256; i++) records.push(tail);
  return concat([body, ...records, new Uint8Array(4)]);
}

/** Disk number 0xFFFF. The counted directory is one record, and no ZIP64 signature is present. */
function docxZip64DiskNumber(): Uint8Array {
  const body = local('word/document.xml', docXml);
  const one = central('word/document.xml', docXml.length, 0);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 4, 0xffff);
  u16(view, 8, 1);
  u16(view, 10, 1);
  u32(view, 12, one.length);
  u32(view, 16, body.length);
  return concat([body, one, eocd]);
}

/** The ZIP64 locator occupies the 20 bytes immediately before the end record. */
function docxZip64Locator(): Uint8Array {
  const body = local('word/document.xml', docXml);
  const one = central('word/document.xml', docXml.length, 0);
  const locator = new Uint8Array(20);
  locator.set([0x50, 0x4b, 0x06, 0x07], 0);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 1);
  u16(view, 10, 1);
  u32(view, 12, one.length);
  u32(view, 16, body.length);
  return concat([body, one, locator, eocd]);
}

/** A real document plus stored media whose bytes contain ZIP64 signatures. */
function docxStoredMediaWithZip64Marks(): Uint8Array {
  const media = new Uint8Array(64);
  media.set([0x50, 0x4b, 0x06, 0x06], 8);
  media.set([0x50, 0x4b, 0x06, 0x07], 24);
  const doc = local('word/document.xml', docXml);
  const blob = local('word/media/blob.bin', media);
  const locals = concat([doc, blob]);
  const cd = concat([
    central('word/document.xml', docXml.length, 0),
    central('word/media/blob.bin', media.length, doc.length),
  ]);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 2);
  u16(view, 10, 2);
  u32(view, 12, cd.length);
  u32(view, 16, locals.length);
  return concat([locals, cd, eocd]);
}

/** A stored zip of `count` one-byte files. Its central-directory signatures sit in the bytes. */
function zipOfEntries(count: number): Uint8Array {
  const payload = new Uint8Array([0x61]);
  const locals: Uint8Array[] = [];
  const records: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const name = `e${i}`;
    const body = local(name, payload);
    locals.push(body);
    records.push(central(name, payload.length, offset));
    offset += body.length;
  }
  const packed = concat(locals);
  const cd = concat(records);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, count);
  u16(view, 10, count);
  u32(view, 12, cd.length);
  u32(view, 16, packed.length);
  return concat([packed, cd, eocd]);
}

/** The outer directory has two records. The stored part is a zip of 300 entries. */
function docxWithEmbeddedZip(): Uint8Array {
  const inner = zipOfEntries(300);
  const doc = local('word/document.xml', docXml);
  const embedded = local('word/embeddings/pkg.zip', inner);
  const locals = concat([doc, embedded]);
  const cd = concat([
    central('word/document.xml', docXml.length, 0),
    central('word/embeddings/pkg.zip', inner.length, doc.length),
  ]);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 2);
  u16(view, 10, 2);
  u32(view, 12, cd.length);
  u32(view, 16, locals.length);
  return concat([locals, cd, eocd]);
}

/**
 * Central-directory signatures sit in front of a normal document. JSZip shifts its
 * read by that prefix. A walk that starts at the raw central-directory offset counts
 * those signatures instead.
 */
function docxPrependedWithCentralSignatures(): Uint8Array {
  const doc = local('word/document.xml', docXml);
  const one = central('word/document.xml', docXml.length, 0);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 1);
  u16(view, 10, 1);
  u32(view, 12, one.length);
  u32(view, 16, doc.length);
  const zip = concat([doc, one, eocd]);
  const fake = central('a', 1, 0);
  const records: Uint8Array[] = [];
  for (let i = 0; i < 300; i++) records.push(fake);
  const prefix = concat([new Uint8Array(doc.length), ...records]);
  return concat([prefix, zip]);
}

const FX2_LARGE = 26_214_400;
const FX2_SMALL = 5_242_880;
/** Absolute hit in Devin's layout, whose media starts at byte 1558. */
const FX2_HITS = {
  'large-20': { at: 22_559_934 - 1558, kind: 0x06 },
  'large-99': { at: 10_911_873 - 1558, kind: 0x06 },
  'large-266': { at: 8_969_398 - 1558, kind: 0x07 },
  'small-92': { at: 3_108_266 - 1558, kind: 0x06 },
} as const;

/**
 * AES-256-CTR keystream of zeros. Key is SHA-256 of `fr-key:` + label.
 * IV is the first 16 bytes of SHA-256 of `fr-iv:` + label.
 */
function fx2Media(label: keyof typeof FX2_HITS, size: number): Uint8Array {
  const key = createHash('sha256').update(`vision-pr27-83af3ecc-fr-key:${label}`).digest();
  const iv = createHash('sha256')
    .update(`vision-pr27-83af3ecc-fr-iv:${label}`)
    .digest()
    .subarray(0, 16);
  const stream = createCipheriv('aes-256-ctr', key, iv).update(Buffer.alloc(size));
  return new Uint8Array(stream.buffer, stream.byteOffset, stream.byteLength);
}

function mediaSpan(bytes: Uint8Array, name: string): { start: number; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 30 <= bytes.length; i++) {
    if (view.getUint32(i, true) !== 0x04034b50) continue;
    const nameLen = view.getUint16(i + 26, true);
    const extraLen = view.getUint16(i + 28, true);
    const found = new TextDecoder().decode(bytes.subarray(i + 30, i + 30 + nameLen));
    if (found !== name) continue;
    const size = view.getUint32(i + 18, true);
    const start = i + 30 + nameLen + extraLen;
    return { start, end: start + size };
  }
  throw new Error(`no local part ${name}`);
}

function zip64Marks(bytes: Uint8Array): number {
  let count = 0;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0x50 || bytes[i + 1] !== 0x4b || bytes[i + 2] !== 0x06) continue;
    if (bytes[i + 3] === 0x06 || bytes[i + 3] === 0x07) count += 1;
  }
  return count;
}

/** Stored document plus `word/media/blob.bin`. */
function docxWithStoredMedia(media: Uint8Array): Uint8Array {
  const doc = local('word/document.xml', docXml);
  const blob = local('word/media/blob.bin', media);
  const locals = concat([doc, blob]);
  const cd = concat([
    central('word/document.xml', docXml.length, 0),
    central('word/media/blob.bin', media.length, doc.length),
  ]);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 2);
  u16(view, 10, 2);
  u32(view, 12, cd.length);
  u32(view, 16, locals.length);
  return concat([locals, cd, eocd]);
}

/** PK\x06\x07 sits in the end-record comment, after the locator slot. */
function docxZip64MarkInComment(): Uint8Array {
  const doc = local('word/document.xml', docXml);
  const one = central('word/document.xml', docXml.length, 0);
  const comment = new Uint8Array(32);
  comment.set([0x50, 0x4b, 0x06, 0x07], 8);
  const eocd = new Uint8Array(22 + comment.length);
  const view = new DataView(eocd.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, 1);
  u16(view, 10, 1);
  u32(view, 12, one.length);
  u32(view, 16, doc.length);
  u16(view, 20, comment.length);
  eocd.set(comment, 22);
  return concat([doc, one, eocd]);
}

describe('docx entry count before load', () => {
  it('refuses a central directory that continues past the end record before ZipEntries.load', async () => {
    const before = docxZipEntryLoads();
    const bytes = docxPastEndRecord();
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
    expect(docxZipEntryLoads()).toBe(before);
  });

  it('refuses a ZIP64 disk number before ZipEntries.load', async () => {
    const disk = docxZipEntryLoads();
    await expect(parseDocument(docxZip64DiskNumber(), DOCX)).rejects.toThrow(
      'That file is too large',
    );
    expect(docxZipEntryLoads()).toBe(disk);

    const locator = docxZipEntryLoads();
    await expect(parseDocument(docxZip64Locator(), DOCX)).rejects.toThrow('That file is too large');
    expect(docxZipEntryLoads()).toBe(locator);
  });

  it('accepts a document prepended with central-directory signatures', async () => {
    const before = docxZipEntryLoads();
    const text = await parseDocument(docxPrependedWithCentralSignatures(), DOCX);
    expect(text).toContain(PHRASE);
    expect(docxZipEntryLoads()).toBe(before + 1);
  });

  it('accepts a stored embedded zip of 300 entries', async () => {
    const before = docxZipEntryLoads();
    const text = await parseDocument(docxWithEmbeddedZip(), DOCX);
    expect(text).toContain(PHRASE);
    expect(docxZipEntryLoads()).toBe(before + 1);
  });

  it('accepts a ZIP64 mark that sits only in the end-record comment', async () => {
    const bytes = docxZip64MarkInComment();
    expect(zip64Marks(bytes)).toBe(1);
    const before = docxZipEntryLoads();
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
    expect(docxZipEntryLoads()).toBe(before + 1);
  });

  it('accepts a zero-filled 25 MiB stored part', async () => {
    const bytes = docxWithStoredMedia(new Uint8Array(25 * 1024 * 1024));
    expect(zip64Marks(bytes)).toBe(0);
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
  }, 60_000);

  it.each([
    ['large-20', FX2_LARGE],
    ['large-99', FX2_LARGE],
    ['large-266', FX2_LARGE],
    ['small-92', FX2_SMALL],
  ] as const)(
    'accepts stored AES-256-CTR media %s',
    async (label, size) => {
      const media = fx2Media(label, size);
      const hit = FX2_HITS[label];
      expect(Array.from(media.subarray(hit.at, hit.at + 4))).toEqual([0x50, 0x4b, 0x06, hit.kind]);
      const bytes = docxWithStoredMedia(media);
      const span = mediaSpan(bytes, 'word/media/blob.bin');
      const absolute = span.start + hit.at;
      expect(absolute).toBeGreaterThanOrEqual(span.start);
      expect(absolute).toBeLessThan(span.end);
      expect(Array.from(bytes.subarray(absolute, absolute + 4))).toEqual([
        0x50,
        0x4b,
        0x06,
        hit.kind,
      ]);
      const before = docxZipEntryLoads();
      expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
      expect(docxZipEntryLoads()).toBe(before + 1);
    },
    60_000,
  );

  it('accepts stored media that contains ZIP64 signatures', async () => {
    const before = docxZipEntryLoads();
    const text = await parseDocument(docxStoredMediaWithZip64Marks(), DOCX);
    expect(text).toContain(PHRASE);
    expect(docxZipEntryLoads()).toBe(before + 1);
  });
});
