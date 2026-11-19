/**
 * Turns an uploaded file into plain text. PDF uses unpdf, DOCX uses mammoth, and XLSX and PPTX
 * are read from their XML with JSZip. TXT and MD are decoded as UTF-8.
 * A library error becomes a fixed validation message: the bytes are not repeated.
 */

import { AppError } from '@vision/core';
import JSZip from 'jszip';
import mammoth from 'mammoth/mammoth.browser.js';
import { extractText } from 'unpdf';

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
  return [...xml.matchAll(pattern)].map((match) => decodeXml(match[1] ?? ''));
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

async function extractPdf(bytes: Uint8Array): Promise<string> {
  // pdf.js detaches the buffer it is given. The caller still needs its own copy.
  const copy = copyBytes(bytes);
  try {
    const { text } = await extractText(copy, { mergePages: true });
    return (Array.isArray(text) ? text.join('\n') : text).trim();
  } catch {
    unreadable();
  }
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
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
