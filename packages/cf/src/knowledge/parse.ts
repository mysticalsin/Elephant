// The browser bundle has no types of its own. This names the module for the checker.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./mammoth-browser.d.ts" />
/**
 * Turns an uploaded file into plain text. PDF uses unpdf, DOCX uses mammoth, and XLSX and PPTX
 * are read from their XML with JSZip. TXT and MD are decoded as UTF-8.
 * A library error becomes a fixed validation message: the bytes are not repeated.
 */

import { AppError } from '@vision/core';
import JSZip from 'jszip';
import mammoth from 'mammoth/mammoth.browser.js';
import { extractText, getDocumentProxy } from 'unpdf';

const MAX_ZIP_ENTRIES = 64;
const MAX_ZIP_UNCOMPRESSED = 8 * 1024 * 1024;
const MAX_ZIP_RATIO = 100;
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

function textsMatching(xml: string, pattern: RegExp): string[] {
  if (xml.length > MAX_XML_CHARS) throw new AppError('validation', 'That file is too large');
  const out: string[] = [];
  for (const match of xml.matchAll(pattern)) {
    if (out.length >= MAX_XML_MATCHES) throw new AppError('validation', 'That file is too large');
    out.push(decodeXml(match[1] ?? ''));
  }
  return out;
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

async function extractDocx(bytes: Uint8Array): Promise<string> {
  assertZipSafe(bytes);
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

async function sharedStrings(zip: JSZip): Promise<string[]> {
  const file = zip.file('xl/sharedStrings.xml');
  if (!file) return [];
  const xml = await file.async('string');
  const items = xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
  return items.map((item) => textsMatching(item, /<t[^>]*>([^<]*)<\/t>/g).join(''));
}

function cellText(attrs: string, inner: string, shared: readonly string[]): string {
  const type = /(?:^|\s)t="([^"]*)"/.exec(attrs)?.[1] ?? '';
  if (type === 'inlineStr') return textsMatching(inner, /<t[^>]*>([^<]*)<\/t>/g).join('');
  const raw = decodeXml(/<v[^>]*>([^<]*)<\/v>/.exec(inner)?.[1] ?? '');
  if (type === 's') return shared[Number(raw)] ?? '';
  return raw;
}

/** Worksheet text from the package XML: inline strings, shared strings and plain values. */
async function extractXlsx(bytes: Uint8Array): Promise<string> {
  assertZipSafe(bytes);
  try {
    const zip = await JSZip.loadAsync(bytes);
    const shared = await sharedStrings(zip);
    const names = Object.keys(zip.files)
      .filter((name) => /xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort();
    const lines: string[] = [];
    for (const name of names) {
      const file = zip.files[name];
      if (!file) continue;
      const xml = await file.async('string');
      const rows = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
      for (const row of rows) {
        const values = [...row.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)]
          .map((cell) => cellText(cell[1] ?? '', cell[2] ?? '', shared))
          .filter((value) => value !== '');
        if (values.length > 0) lines.push(values.join('\t'));
      }
    }
    return lines.join('\n').trim();
  } catch {
    unreadable();
  }
}

async function extractPptx(bytes: Uint8Array): Promise<string> {
  assertZipSafe(bytes);
  try {
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files)
      .filter((name) => /ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort();
    const lines: string[] = [];
    for (const name of names) {
      const file = zip.files[name];
      if (!file) continue;
      const xml = await file.async('string');
      lines.push(...textsMatching(xml, /<a:t[^>]*>([^<]*)<\/a:t>/g));
    }
    return lines.join('\n').trim();
  } catch {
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
