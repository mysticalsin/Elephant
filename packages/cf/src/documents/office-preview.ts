/**
 * Inline OOXML Office Preview (DOCX / PPTX / XLSX) ported from mysticalsin/mandoc
 * and adapted to JSZip (already bundled in @vision/cf) with zip-bomb entry caps (#17).
 */
import JSZip from 'jszip';

const MAX_CHARS = 20_000;
export const MAX_PREVIEW_BYTES = 16 * 1024 * 1024;
export const MAX_PREVIEW_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_SLIDES = 100;
const MAX_ROWS = 100;
const MAX_COLS = 26;
const MAX_BLOCKS = 400;
const DEFAULT_SLIDE_CX = 9_144_000;
const DEFAULT_SLIDE_CY = 6_858_000;

export type OfficeFileType = 'docx' | 'pptx' | 'xlsx';

export type DocxBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'table'; rows: string[][] };

export interface SlideBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OfficeSheet {
  name: string;
  rows: string[][];
}

export type OfficePreview =
  | { kind: 'docx'; text: string; paragraphs: string[]; blocks: DocxBlock[] }
  | { kind: 'pptx'; text: string; slides: string[]; frames: { boxes: SlideBox[] }[] }
  | { kind: 'xlsx'; text: string; rows: string[][]; sheets: OfficeSheet[] };

export function detectOfficeFileType(filename: string, contentType?: string): OfficeFileType | null {
  const low = filename.toLowerCase();
  const ct = (contentType ?? '').toLowerCase();
  if (low.endsWith('.docx') || ct.includes('wordprocessingml')) return 'docx';
  if (low.endsWith('.pptx') || ct.includes('presentationml')) return 'pptx';
  if (low.endsWith('.xlsx') || ct.includes('spreadsheetml')) return 'xlsx';
  return null;
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

function runs(xml: string, tag: 'w:t' | 'a:t' | 't'): string[] {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g');
  return [...xml.matchAll(pattern)].map((match) => decodeXml(match[1] ?? ''));
}

function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function cap(parts: string[], limit: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const part of parts) {
    if (used >= limit) break;
    const next = part.slice(0, limit - used);
    if (!next) break;
    out.push(next);
    used += next.length;
  }
  return out;
}

function wanted(fileType: OfficeFileType, name: string): boolean {
  if (fileType === 'docx') return name === 'word/document.xml';
  if (fileType === 'pptx') {
    return name === 'ppt/presentation.xml' || /^ppt\/slides\/slide\d+\.xml$/.test(name);
  }
  return (
    name === 'xl/sharedStrings.xml' ||
    name === 'xl/workbook.xml' ||
    name === 'xl/_rels/workbook.xml.rels' ||
    /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
  );
}

async function readOfficeZip(
  bytes: Uint8Array,
  fileType: OfficeFileType,
): Promise<Record<string, string> | null> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const out: Record<string, string> = {};
    let kept = 0;
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir || !wanted(fileType, name)) continue;
      if (kept >= MAX_SLIDES + 4) break;
      const content = await entry.async('uint8array');
      if (content.byteLength > MAX_PREVIEW_ENTRY_BYTES) return null;
      out[name] = new TextDecoder('utf-8').decode(content);
      kept += 1;
    }
    return out;
  } catch {
    return null;
  }
}

function tagAt(xml: string, index: number, name: string): boolean {
  if (!xml.startsWith(`<${name}`, index)) return false;
  const next = xml[index + name.length + 1];
  return next === undefined || /[\s>/]/.test(next);
}

function indexOfTag(xml: string, name: string, from: number): number {
  let cursor = from;
  while (cursor < xml.length) {
    const found = xml.indexOf(`<${name}`, cursor);
    if (found < 0) return -1;
    if (tagAt(xml, found, name)) return found;
    cursor = found + name.length + 1;
  }
  return -1;
}

function elementEnd(xml: string, openAt: number, name: string): number {
  const close = xml.indexOf('>', openAt);
  if (close < 0) return -1;
  if (xml[close - 1] === '/') return close + 1;
  let depth = 1;
  let cursor = close + 1;
  const closeToken = `</${name}>`;
  while (cursor < xml.length && depth > 0) {
    const nextOpen = indexOfTag(xml, name, cursor);
    const nextClose = xml.indexOf(closeToken, cursor);
    if (nextClose < 0) return -1;
    if (nextOpen >= 0 && nextOpen < nextClose) {
      const innerClose = xml.indexOf('>', nextOpen);
      if (innerClose < 0) return -1;
      cursor = innerClose + 1;
      if (xml[innerClose - 1] !== '/') depth += 1;
      continue;
    }
    depth -= 1;
    cursor = nextClose + closeToken.length;
    if (depth === 0) return cursor;
  }
  return -1;
}

function paragraphBlock(xml: string): DocxBlock | null {
  const text = tidy(runs(xml, 'w:t').join(''));
  if (!text) return null;
  const style = /<w:pStyle\b[^>]*\bw:val="([^"]+)"/.exec(xml)?.[1] ?? '';
  const heading = /^Heading([1-6])$/i.exec(style);
  if (heading) return { kind: 'heading', level: Number(heading[1]), text };
  if (style.toLowerCase() === 'title') return { kind: 'heading', level: 1, text };
  return { kind: 'paragraph', text };
}

function tableRows(table: string): string[][] {
  const rows: string[][] = [];
  let cursor = table.indexOf('>') + 1;
  while (cursor > 0 && cursor < table.length && rows.length < MAX_ROWS) {
    const rowAt = indexOfTag(table, 'w:tr', cursor);
    if (rowAt < 0) break;
    const rowEnd = elementEnd(table, rowAt, 'w:tr');
    if (rowEnd < 0) break;
    const row = table.slice(rowAt, rowEnd);
    const cells: string[] = [];
    let cellCursor = row.indexOf('>') + 1;
    while (cellCursor > 0 && cellCursor < row.length && cells.length < MAX_COLS) {
      const cellAt = indexOfTag(row, 'w:tc', cellCursor);
      if (cellAt < 0) break;
      const cellEnd = elementEnd(row, cellAt, 'w:tc');
      if (cellEnd < 0) break;
      cells.push(tidy(runs(row.slice(cellAt, cellEnd), 'w:t').join(' ')));
      cellCursor = cellEnd;
    }
    rows.push(cells);
    cursor = rowEnd;
  }
  return rows;
}

function docxBlocks(xml: string): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  let cursor = 0;
  while (cursor < xml.length && blocks.length < MAX_BLOCKS) {
    const paragraphAt = indexOfTag(xml, 'w:p', cursor);
    const tableAt = indexOfTag(xml, 'w:tbl', cursor);
    if (paragraphAt < 0 && tableAt < 0) break;
    if (tableAt >= 0 && (paragraphAt < 0 || tableAt < paragraphAt)) {
      const end = elementEnd(xml, tableAt, 'w:tbl');
      if (end < 0) break;
      const rows = tableRows(xml.slice(tableAt, end));
      if (rows.length > 0) blocks.push({ kind: 'table', rows });
      cursor = end;
      continue;
    }
    const end = elementEnd(xml, paragraphAt, 'w:p');
    if (end < 0) break;
    const block = paragraphBlock(xml.slice(paragraphAt, end));
    if (block) blocks.push(block);
    cursor = end;
  }
  return blocks;
}

function attrNumber(source: string, name: string): number | null {
  const match = new RegExp(`\\b${name}="(-?\\d+(?:\\.\\d+)?)"`).exec(source);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function fraction(part: number, whole: number): number {
  if (!(whole > 0)) return 0;
  return Math.round((part / whole) * 10_000) / 10_000;
}

function slideLines(xml: string): string {
  const chunks = xml.includes('</a:p>') ? xml.split('</a:p>') : [xml];
  const lines = chunks.map((part) => tidy(runs(part, 'a:t').join(''))).filter(Boolean);
  return cap(lines, MAX_CHARS).join('\n');
}

function collectShapes(xml: string, size: { cx: number; cy: number }, out: SlideBox[]): void {
  let cursor = 0;
  while (cursor < xml.length && out.length < 200) {
    const shapeAt = indexOfTag(xml, 'p:sp', cursor);
    if (shapeAt < 0) break;
    const end = elementEnd(xml, shapeAt, 'p:sp');
    if (end < 0) break;
    const shape = xml.slice(shapeAt, end);
    const text = tidy(runs(shape, 'a:t').join(' '));
    if (text) {
      const off = /<a:off\b([^>]*)\/?>/.exec(shape)?.[1] ?? '';
      const ext = /<a:ext\b([^>]*)\/?>/.exec(shape)?.[1] ?? '';
      const x = attrNumber(off, 'x');
      const y = attrNumber(off, 'y');
      const cx = attrNumber(ext, 'cx');
      const cy = attrNumber(ext, 'cy');
      if (x == null || y == null || cx == null || cy == null) {
        out.push({ text, x: 0.08, y: 0.08, w: 0.84, h: 0.16 });
      } else {
        out.push({
          text,
          x: fraction(x, size.cx),
          y: fraction(y, size.cy),
          w: fraction(cx, size.cx),
          h: fraction(cy, size.cy),
        });
      }
    }
    cursor = end;
  }
}

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const part of xml.split('</si>')) {
    const start = part.lastIndexOf('<si');
    if (start < 0) continue;
    out.push(runs(part.slice(start), 't').join(''));
  }
  return out;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? '';
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function cellValue(attrs: string, inner: string, strings: string[]): string {
  if (/\bt="s"/.test(attrs)) {
    const id = Number(/<v>([^<]*)<\/v>/.exec(inner)?.[1] ?? '');
    return strings[id] ?? '';
  }
  if (/\bt="inlineStr"/.test(attrs)) return runs(inner, 't').join('');
  if (/\bt="b"/.test(attrs)) return /<v>([^<]*)<\/v>/.exec(inner)?.[1] === '1' ? 'TRUE' : 'FALSE';
  return decodeXml(/<v>([^<]*)<\/v>/.exec(inner)?.[1] ?? '');
}

function sheetGrid(xml: string, strings: string[]): string[][] {
  const source = xml.includes('</row>') ? xml : `<row>${xml}</row>`;
  const placed = new Map<number, string[]>();
  let maxRow = -1;
  let sequential = 0;
  let used = 0;
  for (const part of source.split('</row>')) {
    if (used >= MAX_CHARS) break;
    const start = part.lastIndexOf('<row');
    if (start < 0) continue;
    const slice = part.slice(start);
    const declared = Number(/\br="(\d+)"/.exec(slice)?.[1] ?? '');
    const rowIndex = Number.isInteger(declared) && declared > 0 ? declared - 1 : sequential;
    sequential = rowIndex + 1;
    if (rowIndex < 0 || rowIndex >= MAX_ROWS) continue;
    const cells: string[] = [];
    let filled = false;
    for (const match of slice.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = match[1] ?? '';
      const ref = /\br="([A-Z]+)\d+"/i.exec(attrs)?.[1] ?? '';
      const index = ref ? columnIndex(ref) : cells.length;
      if (index < 0 || index >= MAX_COLS || used >= MAX_CHARS) continue;
      const value = tidy(cellValue(attrs, match[2] ?? '', strings)).slice(0, MAX_CHARS - used);
      used += value.length;
      while (cells.length < index) cells.push('');
      cells[index] = value;
      if (value) filled = true;
    }
    if (!filled) continue;
    placed.set(rowIndex, cells);
    maxRow = Math.max(maxRow, rowIndex);
  }
  const rows: string[][] = [];
  for (let row = 0; row <= maxRow; row += 1) rows.push(placed.get(row) ?? []);
  return rows;
}

export async function previewOfficeDocument(
  bytes: Uint8Array,
  fileType: OfficeFileType,
): Promise<OfficePreview | null> {
  if (bytes.byteLength > MAX_PREVIEW_BYTES) return null;
  const files = await readOfficeZip(bytes, fileType);
  if (!files) return null;

  if (fileType === 'docx') {
    const xml = files['word/document.xml'];
    if (!xml) return null;
    const blocks = docxBlocks(xml);
    const paragraphs = cap(
      blocks.flatMap((b) => (b.kind === 'table' ? [] : [b.text])),
      MAX_CHARS,
    );
    if (blocks.length === 0) return null;
    return { kind: 'docx', paragraphs, blocks, text: paragraphs.join('\n') };
  }

  if (fileType === 'pptx') {
    const names = Object.keys(files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .slice(0, MAX_SLIDES);
    if (names.length === 0) return null;
    const presXml = files['ppt/presentation.xml'] ?? '';
    const szTag = /<p:sldSz\b([^>]*)\/?>/.exec(presXml)?.[1] ?? '';
    const size = {
      cx: attrNumber(szTag, 'cx') ?? DEFAULT_SLIDE_CX,
      cy: attrNumber(szTag, 'cy') ?? DEFAULT_SLIDE_CY,
    };
    const slides = names.map((name) => slideLines(files[name] ?? ''));
    const frames = names.map((name) => {
      const boxes: SlideBox[] = [];
      collectShapes(files[name] ?? '', size, boxes);
      if (boxes.length === 0) {
        const text = slideLines(files[name] ?? '');
        if (text) boxes.push({ text, x: 0.08, y: 0.08, w: 0.84, h: 0.16 });
      }
      return { boxes };
    });
    const text = slides
      .map((slide, idx) => `Slide ${idx + 1}. ${slide}`)
      .join('\n')
      .slice(0, MAX_CHARS);
    return { kind: 'pptx', slides, frames, text };
  }

  const strings = sharedStrings(files['xl/sharedStrings.xml'] ?? '');
  const sheetXml = files['xl/worksheets/sheet1.xml'];
  if (!sheetXml) return null;
  const rows = sheetGrid(sheetXml, strings);
  const sheets: OfficeSheet[] = [{ name: 'Sheet 1', rows }];
  const text = tidy(rows.flat().join(' ')).slice(0, MAX_CHARS);
  return { kind: 'xlsx', rows, sheets, text };
}
