// The browser bundle has no types of its own. This names the module for the checker.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./mammoth-browser.d.ts" />
/**
 * Turns an uploaded file into plain text. PDF uses unpdf, DOCX uses mammoth, and XLSX and PPTX
 * are read from their XML with JSZip. TXT and MD are decoded as UTF-8.
 * A library error becomes a fixed validation message: the bytes are not repeated.
 */

import { AppError } from '@vision/core';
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
const ZIP64_SIZE = 0xffffffff;
const ZIP64_COUNT = 0xffff;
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

function zipView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The end-of-central-directory record, checked against its own comment length. */
function findEocd(bytes: Uint8Array): number {
  const view = zipView(bytes);
  const start = Math.max(0, bytes.byteLength - (22 + 0xffff));
  for (let i = bytes.byteLength - 22; i >= start; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) return i;
  }
  return -1;
}

interface CentralRecord {
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  name: string;
}

/**
 * Central-directory records. JSZip trusts this list, including an entry whose local
 * header sits inside another entry's stored bytes. The count is capped while walking.
 */
function centralRecords(bytes: Uint8Array): CentralRecord[] {
  const eocd = findEocd(bytes);
  if (eocd < 0) unreadable();
  const view = zipView(bytes);
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) unreadable();
  const records = view.getUint16(eocd + 10, true);
  if (records === ZIP64_COUNT || records > DOCX_MAX_ENTRIES) docxTooLarge('entries', records, 0);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdSize === ZIP64_SIZE || cdOffset === ZIP64_SIZE) docxTooLarge('entries', records, 0);
  if (cdOffset > bytes.byteLength || cdSize > bytes.byteLength - cdOffset) unreadable();
  const end = cdOffset + cdSize;
  const entries: CentralRecord[] = [];
  let at = cdOffset;
  while (at + 46 <= end && view.getUint32(at, true) === 0x02014b50) {
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const uncompressedSize = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const nameStart = at + 46;
    const next = nameStart + nameLen + extraLen + commentLen;
    if (next <= at || next > end) unreadable();
    entries.push({
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
      name: new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen)),
    });
    if (entries.length > DOCX_MAX_ENTRIES) docxTooLarge('entries', entries.length, 0);
    at = next;
  }
  if (entries.length === 0) unreadable();
  return entries;
}

/** Compressed bytes for one central-directory entry, using that entry's size and local offset. */
function centralPayload(bytes: Uint8Array, entry: CentralRecord): Uint8Array {
  if (entry.localOffset > bytes.byteLength - 30) unreadable();
  const view = zipView(bytes);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) unreadable();
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  if (start < entry.localOffset || start > bytes.byteLength) unreadable();
  if (entry.compressedSize > bytes.byteLength - start) unreadable();
  return bytes.subarray(start, start + entry.compressedSize);
}

/**
 * Caps a DOCX by the central directory mammoth will read. Declared sizes are checked
 * first. A stream whose declared size stays small is still stopped while it inflates.
 */
async function capDocxCentralDirectory(bytes: Uint8Array): Promise<void> {
  const entries = centralRecords(bytes);
  let total = 0;
  let index = 0;
  for (const entry of entries) {
    index += 1;
    if (entry.name.endsWith('/')) continue;
    if (entry.compressedSize === ZIP64_SIZE || entry.uncompressedSize === ZIP64_SIZE) {
      docxTooLarge('entry', index, total);
    }
    const totalRoom = DOCX_MAX_TOTAL_BYTES - total;
    if (entry.uncompressedSize > DOCX_MAX_ENTRY_BYTES) docxTooLarge('entry', index, total);
    if (entry.uncompressedSize > totalRoom) docxTooLarge('total', index, total);
    if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_ZIP_RATIO) {
      docxTooLarge('entry', index, total);
    }
    const room = Math.min(DOCX_MAX_ENTRY_BYTES, totalRoom);
    try {
      const inflated = await inflateCapped(entry.method, centralPayload(bytes, entry), room);
      total += inflated.byteLength;
    } catch (err) {
      if (err instanceof AppError && err.message === 'That file is too large') {
        docxTooLarge(totalRoom < DOCX_MAX_ENTRY_BYTES ? 'total' : 'entry', index, total);
      }
      throw err;
    }
  }
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
  await capDocxCentralDirectory(bytes);
  // The browser build (what Workers resolve) accepts arrayBuffer and rejects buffer.
  const copy = copyBytes(bytes);
  try {
    const arrayBuffer = copy.buffer.slice(
      copy.byteOffset,
      copy.byteOffset + copy.byteLength,
    ) as ArrayBuffer;
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result.value.trim();
  } catch {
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
