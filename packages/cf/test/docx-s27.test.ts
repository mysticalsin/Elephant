/**
 * The three zip views JSZip reads and the old central-directory walk does not.
 * A file that gets past the cap must show it: mammoth received an oversized inflate,
 * or the bytes JSZip inflates are past the cap. "Could not be read" is not that proof.
 */
import { inflateRawSync } from 'node:zlib';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import mammoth from 'mammoth/mammoth.browser.js';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@vision/cf';
import {
  docxLyingUncompressed,
  docxRouteCentralName,
  docxRoutePrepended,
  docxRouteTwoEocd,
} from './fixtures/docx-s27-fixtures.js';

const require = createRequire(import.meta.url);
const ZipEntries = require('jszip/lib/zipEntries.js') as new (options: {
  decodeFileName: (data: Uint8Array) => string;
}) => {
  files: {
    fileNameStr: string;
    decompressed: { compressedContent: Uint8Array; compression: { magic: string } };
  }[];
  load(data: Uint8Array): void;
};

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const PART = 32 * 1024 * 1024;

/** What the old walk keeps: comment-to-EOF directory, absolute offsets, skip a trailing slash. */
function oldViewFiles(bytes: Uint8Array): { name: string; data: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('old view has no end record');
  const files: { name: string; data: Uint8Array }[] = [];
  let at = view.getUint32(eocd + 16, true);
  const end = at + view.getUint32(eocd + 12, true);
  while (at + 46 <= end && view.getUint32(at, true) === 0x02014b50) {
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    if (!name.endsWith('/')) {
      if (view.getUint32(offset, true) !== 0x04034b50) throw new Error(`old view missed ${name}`);
      const localName = view.getUint16(offset + 26, true);
      const localExtra = view.getUint16(offset + 28, true);
      const start = offset + 30 + localName + localExtra;
      const data = bytes.subarray(start, start + compressed);
      files.push({ name, data: method === 8 ? inflateRawSync(data) : data });
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

async function textOf(files: { name: string; data: Uint8Array }[]): Promise<string> {
  const zip = new JSZip();
  for (const file of files) zip.file(file.name, file.data);
  const stored = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  const copy = new Uint8Array(stored);
  const arrayBuffer = copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value.trim();
}

/** Bytes JSZip actually inflates, so a bypass can be shown without trusting the parser. */
function jszipInflated(bytes: Uint8Array): number {
  const zip = new ZipEntries({ decodeFileName: (data) => new TextDecoder().decode(data) });
  zip.load(bytes);
  let total = 0;
  for (const entry of zip.files) {
    const raw = entry.decompressed.compressedContent;
    const plain =
      entry.decompressed.compression.magic === '\u0008\u0000' ? inflateRawSync(raw) : raw;
    total += plain.length;
  }
  return total;
}

async function expectCapped(bytes: Uint8Array) {
  let text: string | undefined;
  let error: unknown;
  try {
    text = await parseDocument(bytes, DOCX);
  } catch (err) {
    error = err;
  }
  const capped = error instanceof Error && error.message === 'That file is too large';
  if (!capped) {
    if (typeof text === 'string' && text.length > PART) {
      expect(text.length, 'oversized inflate reached mammoth').toBeLessThanOrEqual(PART);
    }
    expect(jszipInflated(bytes), 'byte counter past the cap').toBeLessThanOrEqual(PART);
  }
  expect(error).toMatchObject({ message: 'That file is too large' });
}

describe('docx cap and the old zip view', () => {
  it('rejects a directory name that hides the local document', async () => {
    const bytes = docxRouteCentralName();
    expect(await textOf(oldViewFiles(bytes))).toBe(PHRASE);
    await expectCapped(bytes);
  }, 60_000);

  it('rejects the end record JSZip keeps when an earlier one lands on the last byte', async () => {
    const bytes = docxRouteTwoEocd();
    expect(await textOf(oldViewFiles(bytes))).toBe(PHRASE);
    await expectCapped(bytes);
  }, 60_000);

  it('rejects a zip whose offsets only line up after the prepended shift', async () => {
    const bytes = docxRoutePrepended();
    expect(await textOf(oldViewFiles(bytes))).toBe(PHRASE);
    await expectCapped(bytes);
  }, 60_000);

  it('rejects a document whose headers lie about the uncompressed size', async () => {
    const bytes = docxLyingUncompressed();
    const plain = oldViewFiles(bytes)[0]?.data ?? new Uint8Array();
    expect(plain.length).toBeGreaterThan(PART);
    expect(new TextDecoder().decode(plain.subarray(0, 5))).toBe('<?xml');
    expect(await textOf([{ name: 'word/document.xml', data: plain }])).toContain(PHRASE);
    await expectCapped(bytes);
  }, 60_000);
});
