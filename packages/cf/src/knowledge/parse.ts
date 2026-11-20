// The browser bundle has no types of its own. This names the module for the checker.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./mammoth-browser.d.ts" />
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./jszip-entries.d.ts" />
/**
 * Turns an uploaded file into plain text. PDF uses unpdf, DOCX uses mammoth, and XLSX and PPTX
 * are read from their XML with JSZip. TXT and MD are decoded as UTF-8.
 * A library error becomes a fixed validation message: the bytes are not repeated.
 */

import { AppError } from '@vision/core';
import JSZip from 'jszip';
import ZipEntries from 'jszip/lib/zipEntries.js';
import mammoth from 'mammoth/mammoth.browser.js';
import { extractText, getDocumentProxy } from 'unpdf';

const MAX_ZIP_ENTRIES = 64;
const MAX_ZIP_UNCOMPRESSED = 8 * 1024 * 1024;
const MAX_ZIP_RATIO = 100;
// DOCX is read from the central directory. A real file under the 25 MiB upload
// has one part per image, so these sit above the local-header caps used for spreadsheets.
const DOCX_MAX_ENTRIES = 256;
const DOCX_MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const DOCX_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
// Text parts handed to mammoth. Media is counted under the caps above, then dropped.
export const DOCX_RETAINED_TEXT_BYTES = 4 * 1024 * 1024;
const ZIP64_SIZE = 0xffffffff;
const MAX_XML_CHARS = 1_000_000;
const MAX_XML_MATCHES = 5_000;
const MAX_PDF_PAGES = 200;
const PDF_MAX_IMAGE_PIXELS = 4_000_000;
const PDF_TIMEOUT_MS = 20_000;

export const MAX_KNOWLEDGE_BYTES = 25 * 1024 * 1024;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function unreadable(): never {
  throw new AppError('validation', 'That file could not be read');
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Reads zip local headers only. A data descriptor or an extreme ratio is refused before inflate. */
function assertZipSafe(bytes: Uint8Array): void {
  if (bytes.byteLength < 30) throw new AppError('validation', 'That file could not be read');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let entries = 0;
  let uncompressed = 0;
  while (offset + 30 <= bytes.byteLength) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    const compressed = view.getUint32(offset + 18, true);
    const rawSize = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    entries += 1;
    if (entries > MAX_ZIP_ENTRIES) throw new AppError('validation', 'That file is too large');
    if ((flags & 0x08) !== 0 || compressed === 0xffffffff || rawSize === 0xffffffff) {
      throw new AppError('validation', 'That file could not be read');
    }
    if (compressed > 0 && rawSize / compressed > MAX_ZIP_RATIO) {
      throw new AppError('validation', 'That file is too large');
    }
    uncompressed += rawSize;
    if (uncompressed > MAX_ZIP_UNCOMPRESSED)
      throw new AppError('validation', 'That file is too large');
    const next = offset + 30 + nameLen + extraLen + compressed;
    if (next < offset || next > bytes.byteLength) {
      throw new AppError('validation', 'That file could not be read');
    }
    offset = next;
  }
  if (entries === 0) throw new AppError('validation', 'That file could not be read');
}

interface ZipEntry {
  name: string;
  method: number;
  data: Uint8Array;
}

/** Local headers name the compressed bytes. Declared uncompressed sizes are not trusted. */
function zipEntries(bytes: Uint8Array): ZipEntry[] {
  if (bytes.byteLength < 30) unreadable();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.byteLength) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const compressed = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    if ((flags & 0x08) !== 0 || compressed === 0xffffffff) unreadable();
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compressed;
    if (dataEnd < dataStart || dataEnd > bytes.byteLength) unreadable();
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen));
    entries.push({ name, method, data: bytes.subarray(dataStart, dataEnd) });
    if (entries.length > MAX_ZIP_ENTRIES)
      throw new AppError('validation', 'That file is too large');
    offset = dataEnd;
  }
  if (entries.length === 0) unreadable();
  return entries;
}

/** Inflates one entry and stops once the output would pass `cap`. */
async function inflateCapped(
  method: number,
  compressed: Uint8Array,
  cap: number,
): Promise<Uint8Array> {
  if (compressed.byteLength > cap) throw new AppError('validation', 'That file is too large');
  if (method === 0) return compressed;
  if (method !== 8) unreadable();
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let tooBig = false;
  const payload = new Uint8Array(compressed);
  const writing = (async () => {
    try {
      await writer.write(payload);
      await writer.close();
    } catch {
      // The reader stopped early.
    }
  })();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > cap) {
        tooBig = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } catch (err) {
    await writing.catch(() => undefined);
    if (err instanceof AppError) throw err;
    unreadable();
  }
  await writing.catch(() => undefined);
  if (tooBig) throw new AppError('validation', 'That file is too large');
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Every entry's real inflated bytes, capped as a total. XML parts are also capped before parsing. */
async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  assertZipSafe(bytes);
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const entry of zipEntries(bytes)) {
    if (entry.name.endsWith('/')) continue;
    const inflated = await inflateCapped(entry.method, entry.data, MAX_ZIP_UNCOMPRESSED - total);
    total += inflated.byteLength;
    if (total > MAX_ZIP_UNCOMPRESSED) throw new AppError('validation', 'That file is too large');
    files.set(entry.name, inflated);
  }
  return files;
}

function xmlText(bytes: Uint8Array): string {
  const xml = new TextDecoder().decode(bytes);
  if (xml.length > MAX_XML_CHARS) throw new AppError('validation', 'That file is too large');
  return xml;
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

async function extractPdf(bytes: Uint8Array): Promise<string> {
  // pdf.js detaches the buffer it is given. The caller still needs its own copy.
  const copy = copyBytes(bytes);
  const read = async () => {
    const doc = await getDocumentProxy(copy, { maxImageSize: PDF_MAX_IMAGE_PIXELS });
    try {
      if (doc.numPages > MAX_PDF_PAGES) throw new AppError('validation', 'That file is too large');
      const { text } = await extractText(doc, { mergePages: true });
      return (Array.isArray(text) ? text.join('\n') : text).trim();
    } finally {
      const closer = doc as { destroy?: () => Promise<void> | void };
      try {
        await closer.destroy?.();
      } catch {
        // The text is already in hand.
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => reject(new Error('pdf timeout')), PDF_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    if (err instanceof AppError) throw err;
    return unreadable();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function docxTooLarge(
  reason: 'entries' | 'entry' | 'total',
  entries: number,
  inflated: number,
): never {
  console.error(
    JSON.stringify({
      event: 'knowledge.docx_inflate_cap',
      reason,
      entries,
      inflated,
    }),
  );
  throw new AppError('validation', 'That file is too large');
}

function entryBytes(data: Uint8Array | string | undefined): Uint8Array {
  if (typeof data === 'string') {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data.charCodeAt(i) & 0xff;
    return out;
  }
  return data ?? new Uint8Array();
}

function entryMethod(magic: string): number {
  if (magic === '\u0000\u0000') return 0;
  if (magic === '\u0008\u0000') return 8;
  unreadable();
}

let zipEntryLoads = 0;

/** How many times this process has called ZipEntries.load. Tests use it to see a count check that runs first. */
export function docxZipEntryLoads(): number {
  return zipEntryLoads;
}

function isTextPart(name: string): boolean {
  const bare = name.replace(/^\/+/, '');
  const lower = bare.toLowerCase();
  if (lower === '[content_types].xml' || lower.endsWith('.rels')) return true;
  if (lower === 'word/document.xml' || lower === 'word/styles.xml') return true;
  if (lower === 'word/numbering.xml' || lower === 'word/footnotes.xml') return true;
  if (lower === 'word/endnotes.xml' || lower === 'word/comments.xml') return true;
  return /^word\/header\d+\.xml$/i.test(bare) || /^word\/footer\d+\.xml$/i.test(bare);
}

/**
 * Refuse a long central directory before ZipEntries allocates one object per record.
 * The records are the ones readCentralDir would push, including a run that continues
 * past the end record. A ZIP64 locator is refused only in the 20 bytes immediately
 * before the end record. The end-record 0xFFFF and 0xFFFFFFFF sentinels are refused
 * as well.
 */
function isCentralSignature(bytes: Uint8Array, at: number): boolean {
  return (
    at + 4 <= bytes.length &&
    bytes[at] === 0x50 &&
    bytes[at + 1] === 0x4b &&
    bytes[at + 2] === 0x01 &&
    bytes[at + 3] === 0x02
  );
}

/**
 * Records JSZip will push in readCentralDir. The start is centralDirOffset plus the
 * same extra-bytes shift readEndOfCentral applies, and the walk does not stop at the
 * end record. Signatures that merely sit inside a stored part are not records.
 */
function refuseLongCentralDirectory(
  bytes: Uint8Array,
  eocd: number,
  cdOffset: number,
  cdSize: number,
): void {
  const extra = eocd - (cdOffset + cdSize);
  if (extra < 0) unreadable();
  let at = cdOffset;
  if (extra > 0 && !isCentralSignature(bytes, eocd)) at = cdOffset + extra;
  if (at < 0 || at > bytes.length) unreadable();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let seen = 0;
  while (isCentralSignature(bytes, at)) {
    if (at + 46 > bytes.length) unreadable();
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const next = at + 46 + nameLen + extraLen + commentLen;
    if (next < at || next > bytes.length) unreadable();
    seen += 1;
    if (seen > DOCX_MAX_ENTRIES) docxTooLarge('entries', seen, 0);
    at = next;
  }
}

function assertEntryCountBeforeLoad(bytes: Uint8Array): void {
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= 0; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) unreadable();
  if (
    eocd >= 20 &&
    bytes[eocd - 20] === 0x50 &&
    bytes[eocd - 19] === 0x4b &&
    bytes[eocd - 18] === 0x06 &&
    bytes[eocd - 17] === 0x07
  ) {
    docxTooLarge('entries', 0, 0);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);
  if (
    view.getUint16(eocd + 4, true) === 0xffff ||
    view.getUint16(eocd + 6, true) === 0xffff ||
    view.getUint16(eocd + 8, true) === 0xffff ||
    count === 0xffff
  ) {
    docxTooLarge('entries', count, 0);
  }
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count > DOCX_MAX_ENTRIES || cdSize === ZIP64_SIZE || cdOffset === ZIP64_SIZE) {
    docxTooLarge('entries', count, 0);
  }
  refuseLongCentralDirectory(bytes, eocd, cdOffset, cdSize);
}

/**
 * The entries JSZip 3.10.2 lists for this buffer. The count is checked before any
 * inflate. A declared size can only refuse a file. It never lets one through.
 */
function jszipEntries(bytes: Uint8Array): ZipEntries['files'] {
  assertEntryCountBeforeLoad(bytes);
  const zip = new ZipEntries({
    decodeFileName: (data) => new TextDecoder().decode(data),
  });
  zipEntryLoads += 1;
  try {
    zip.load(bytes);
  } catch (err) {
    if (err instanceof AppError) throw err;
    unreadable();
  }
  if (zip.files.length > DOCX_MAX_ENTRIES) docxTooLarge('entries', zip.files.length, 0);
  return zip.files;
}

/** A DOCX that contains only the text parts already inflated under the cap, stored. */
async function storeCheckedDocx(
  files: { name: string; dir: boolean; data: Uint8Array }[],
): Promise<Uint8Array> {
  const rebuilt = new JSZip();
  for (const file of files) {
    if (file.name.length === 0) continue;
    if (file.dir || file.name.endsWith('/')) {
      rebuilt.folder(file.name.replace(/\/$/, ''));
      continue;
    }
    rebuilt.file(file.name, file.data);
  }
  return rebuilt.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

/**
 * Count an inflate. Text parts are kept for mammoth. Every other part is dropped
 * after its output length is known, so a large image is not held beside the archive.
 */
async function measureEntry(
  method: number,
  compressed: Uint8Array,
  cap: number,
  keep: boolean,
): Promise<{ size: number; bytes: Uint8Array }> {
  if (compressed.byteLength > cap) throw new AppError('validation', 'That file is too large');
  if (method === 0)
    return { size: compressed.byteLength, bytes: keep ? compressed : new Uint8Array() };
  if (method !== 8) unreadable();
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let tooBig = false;
  // `compressed` is a view of the upload, or a fresh array when JSZip handed us a
  // string. writer.write reads that view and does not detach it, so the next entry
  // can still see the same buffer. Feeding 16 KiB at a time keeps the decompressor
  // to about one chunk instead of the whole output.
  const writing = (async () => {
    try {
      const step = 16 * 1024;
      for (let offset = 0; offset < compressed.byteLength && !tooBig; offset += step) {
        const view = compressed.subarray(offset, Math.min(offset + step, compressed.byteLength));
        // The view shares the upload buffer. write() reads it and does not detach it.
        await writer.write(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
      }
      await writer.close();
    } catch {
      // The reader stopped early.
    }
  })();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > cap) {
        tooBig = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      if (keep) chunks.push(value);
    }
  } catch (err) {
    await writing.catch(() => undefined);
    if (err instanceof AppError) throw err;
    unreadable();
  }
  await writing.catch(() => undefined);
  if (tooBig) throw new AppError('validation', 'That file is too large');
  if (!keep) return { size: total, bytes: new Uint8Array() };
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return { size: total, bytes: out };
}

/**
 * Inflate every entry JSZip lists, including directories and duplicate names.
 * Mammoth receives a stored archive of the text parts only.
 */
async function checkedDocx(bytes: Uint8Array): Promise<Uint8Array> {
  const entries = jszipEntries(bytes);
  const checked: { name: string; dir: boolean; data: Uint8Array }[] = [];
  let total = 0;
  let retained = 0;
  let index = 0;
  for (const entry of entries) {
    index += 1;
    if (entry.compressedSize === ZIP64_SIZE || entry.uncompressedSize === ZIP64_SIZE) {
      docxTooLarge('entry', index, total);
    }
    const totalRoom = DOCX_MAX_TOTAL_BYTES - total;
    if (entry.uncompressedSize > DOCX_MAX_ENTRY_BYTES) docxTooLarge('entry', index, total);
    if (entry.uncompressedSize > totalRoom) docxTooLarge('total', index, total);
    if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_ZIP_RATIO) {
      docxTooLarge('entry', index, total);
    }
    const keep = isTextPart(entry.fileNameStr) && !entry.dir && !entry.fileNameStr.endsWith('/');
    const retainedRoom = DOCX_RETAINED_TEXT_BYTES - retained;
    if (keep && entry.uncompressedSize > retainedRoom) docxTooLarge('total', index, total);
    const room = Math.min(DOCX_MAX_ENTRY_BYTES, totalRoom, keep ? retainedRoom : totalRoom);
    try {
      const measured = await measureEntry(
        entryMethod(entry.decompressed.compression.magic),
        entryBytes(entry.decompressed.compressedContent),
        room,
        keep,
      );
      total += measured.size;
      if (keep) {
        retained += measured.size;
        if (retained > DOCX_RETAINED_TEXT_BYTES) docxTooLarge('total', index, total);
        checked.push({ name: entry.fileNameStr, dir: entry.dir, data: measured.bytes });
      }
    } catch (err) {
      if (err instanceof AppError && err.message === 'That file is too large') {
        docxTooLarge(totalRoom < DOCX_MAX_ENTRY_BYTES ? 'total' : 'entry', index, total);
      }
      throw err;
    }
  }
  return storeCheckedDocx(checked);
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
  const archive = await checkedDocx(bytes);
  if (archive.byteOffset !== 0 || archive.buffer.byteLength !== archive.byteLength) unreadable();
  // The browser build accepts arrayBuffer. This is the generated buffer itself.
  try {
    const result = await mammoth.extractRawText({ arrayBuffer: archive.buffer as ArrayBuffer });
    return result.value.trim();
  } catch (err) {
    if (err instanceof AppError) throw err;
    unreadable();
  }
}

function attr(attrs: string, name: string): string {
  const key = `${name}="`;
  const at = attrs.indexOf(key);
  if (at === -1) return '';
  const start = at + key.length;
  const end = attrs.indexOf('"', start);
  return end === -1 ? '' : attrs.slice(start, end);
}

function collectText(inner: string, tag: string): string[] {
  const parts: string[] = [];
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let cursor = 0;
  while (cursor < inner.length) {
    const at = inner.indexOf(open, cursor);
    if (at === -1) break;
    const start = inner.indexOf('>', at);
    if (start === -1) break;
    const end = inner.indexOf(close, start);
    if (end === -1) break;
    parts.push(decodeXml(inner.slice(start + 1, end)));
    if (parts.length > MAX_XML_MATCHES) throw new AppError('validation', 'That file is too large');
    cursor = end + close.length;
  }
  return parts;
}

function sharedFromXml(xml: string): string[] {
  if (xml.length > MAX_XML_CHARS) throw new AppError('validation', 'That file is too large');
  const items: string[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const at = xml.indexOf('<si', cursor);
    if (at === -1) break;
    const start = xml.indexOf('>', at);
    if (start === -1) break;
    const end = xml.indexOf('</si>', start);
    if (end === -1) break;
    items.push(collectText(xml.slice(start + 1, end), 't').join(''));
    if (items.length > MAX_XML_MATCHES) throw new AppError('validation', 'That file is too large');
    cursor = end + 5;
  }
  return items;
}

function cellValue(attrs: string, inner: string, shared: readonly string[]): string {
  const type = attr(attrs, 't');
  if (type === 'inlineStr') return collectText(inner, 't').join('');
  const raw = decodeXml(collectText(inner, 'v').join(''));
  if (type === 's') return shared[Number(raw)] ?? '';
  return raw;
}

/** One forward pass over rows and cells. An unclosed tag ends the scan. */
function worksheetLines(xml: string, shared: readonly string[]): string[] {
  if (xml.length > MAX_XML_CHARS) throw new AppError('validation', 'That file is too large');
  const lines: string[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const rowAt = xml.indexOf('<row', cursor);
    if (rowAt === -1) break;
    const rowStart = xml.indexOf('>', rowAt);
    if (rowStart === -1) break;
    const rowEnd = xml.indexOf('</row>', rowStart);
    if (rowEnd === -1) break;
    const row = xml.slice(rowStart + 1, rowEnd);
    const values: string[] = [];
    let cellAt = 0;
    while (cellAt < row.length) {
      const at = row.indexOf('<c', cellAt);
      if (at === -1) break;
      const start = row.indexOf('>', at);
      if (start === -1) break;
      const end = row.indexOf('</c>', start);
      if (end === -1) break;
      const value = cellValue(row.slice(at + 2, start), row.slice(start + 1, end), shared);
      if (value !== '') values.push(value);
      if (values.length > MAX_XML_MATCHES)
        throw new AppError('validation', 'That file is too large');
      cellAt = end + 4;
    }
    if (values.length > 0) lines.push(values.join('\t'));
    if (lines.length > MAX_XML_MATCHES) throw new AppError('validation', 'That file is too large');
    cursor = rowEnd + 6;
  }
  return lines;
}

/** Worksheet text from the package XML: inline strings, shared strings and plain values. */
async function extractXlsx(bytes: Uint8Array): Promise<string> {
  try {
    const files = await readZip(bytes);
    const shared = sharedFromXml(xmlText(files.get('xl/sharedStrings.xml') ?? new Uint8Array()));
    const names = [...files.keys()]
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort();
    const lines: string[] = [];
    for (const name of names) {
      const file = files.get(name);
      if (!file) continue;
      lines.push(...worksheetLines(xmlText(file), shared));
    }
    return lines.join('\n').trim();
  } catch (err) {
    if (err instanceof AppError) throw err;
    unreadable();
  }
}

async function extractPptx(bytes: Uint8Array): Promise<string> {
  try {
    const files = await readZip(bytes);
    const names = [...files.keys()]
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort();
    const lines: string[] = [];
    for (const name of names) {
      const file = files.get(name);
      if (!file) continue;
      lines.push(...collectText(xmlText(file), 'a:t'));
    }
    return lines.join('\n').trim();
  } catch (err) {
    if (err instanceof AppError) throw err;
    unreadable();
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
      .decode(bytes)
      .replace(/^\uFEFF/, '');
  } catch {
    unreadable();
  }
}

/**
 * Plain text for a supported media type. Unsupported types and unreadable files throw `validation`.
 * This is the parser later slices call; `extractDocument` is the same function.
 */
export async function parseDocument(bytes: Uint8Array, mediaType: string): Promise<string> {
  switch (mediaType) {
    case 'text/plain':
    case 'text/markdown':
    case 'text/x-markdown':
      return decodeUtf8(bytes);
    case 'application/pdf':
      return extractPdf(bytes);
    case DOCX:
      return extractDocx(bytes);
    case XLSX_TYPE:
      return extractXlsx(bytes);
    case PPTX:
      return extractPptx(bytes);
    default:
      throw new AppError('validation', 'That file type is not supported');
  }
}

export const extractDocument = parseDocument;
