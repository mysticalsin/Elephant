/**
 * Elephant Sign - Zero-Dependency Binary Sealed PDF Engine (Cloudflare Workers Native).
 *
 * Supports two deterministic paths:
 * 1. Incremental PDF stamping when a valid `%PDF-` source attachment is present:
 *    preserves original document bytes and appends a Rain / Elephant Sign forensic
 *    verification banner, subtle watermark, and exact byte-offset incremental `xref`.
 * 2. Full standards-compliant multi-page `%PDF-1.4` vector generation for Markdown
 *    agreements (and automatic fallback for encrypted or unsupported source PDFs),
 *    culminating in an Elephant Sign Certificate of Completion with SHA-256 hashes,
 *    signatory evidence, and tamper-evident audit trail.
 */

export interface SealedAgreementSignerInput {
  name: string;
  email: string;
  role?: string | null | undefined;
  status: string;
  signedAt?: string | null | undefined;
  ipPrefix?: string | null | undefined;
  signatureText?: string | null | undefined;
}

export interface SealedAgreementEventInput {
  action: string;
  actor: string;
  createdAt: string;
  detail?: string | null | undefined;
}

export interface SealedAgreementPdfInput {
  envelopeId: string;
  title: string;
  counterparty: string;
  status: string;
  documentSha256: string;
  sealedSha256?: string | null | undefined;
  bodyMarkdown: string;
  signers: SealedAgreementSignerInput[];
  events: SealedAgreementEventInput[];
  sourcePdfBase64?: string | null | undefined;
}

export interface IncrementalStampInfo {
  envelopeId: string;
  title: string;
  counterparty: string;
  status: string;
  documentSha256: string;
  sealedSha256?: string | null | undefined;
}

interface PdfValue {
  kind: 'dict' | 'array' | 'ref' | 'name' | 'other';
  raw: string;
  inner: string;
}

interface XEntry {
  type: 0 | 1 | 2;
  offset: number;
  gen: number;
  stream?: number;
  index?: number;
}

interface ParsedPdf {
  root: string;
  xrefOffset: number;
  size: number;
  maxNum: number;
  map: Map<number, XEntry>;
}

const TEXT_ENCODER = new TextEncoder();
const MAX_INFLATE_BYTES = 16 * 1024 * 1024;
const PDF_DATA_URL_PREFIX = 'data:application/pdf;base64,';

// ---------------------------------------------------------------------------
// Text Normalization & PDF Literal Escaping
// ---------------------------------------------------------------------------

const ASCII_TRANSLITERATIONS: Readonly<Record<string, string>> = {
  '\u00A0': ' ',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2013': ' - ',
  '\u2014': ', ',
  '\u2026': '...',
  '\u2022': '-',
  '\u00B7': '|',
  '\u20AC': 'EUR ',
  '\u00A3': 'GBP ',
  '\u00E0': 'a',
  '\u00E1': 'a',
  '\u00E2': 'a',
  '\u00E3': 'a',
  '\u00E4': 'a',
  '\u00E5': 'a',
  '\u00E6': 'ae',
  '\u00E7': 'c',
  '\u00E8': 'e',
  '\u00E9': 'e',
  '\u00EA': 'e',
  '\u00EB': 'e',
  '\u00EC': 'i',
  '\u00ED': 'i',
  '\u00EE': 'i',
  '\u00EF': 'i',
  '\u00F1': 'n',
  '\u00F2': 'o',
  '\u00F3': 'o',
  '\u00F4': 'o',
  '\u00F5': 'o',
  '\u00F6': 'o',
  '\u00F8': 'o',
  '\u00F9': 'u',
  '\u00FA': 'u',
  '\u00FB': 'u',
  '\u00FC': 'u',
  '\u00FD': 'y',
  '\u00FF': 'y',
  '\u00C0': 'A',
  '\u00C1': 'A',
  '\u00C2': 'A',
  '\u00C3': 'A',
  '\u00C4': 'A',
  '\u00C5': 'A',
  '\u00C6': 'AE',
  '\u00C7': 'C',
  '\u00C8': 'E',
  '\u00C9': 'E',
  '\u00CA': 'E',
  '\u00CB': 'E',
  '\u00CC': 'I',
  '\u00CD': 'I',
  '\u00CE': 'I',
  '\u00CF': 'I',
  '\u00D1': 'N',
  '\u00D2': 'O',
  '\u00D3': 'O',
  '\u00D4': 'O',
  '\u00D5': 'O',
  '\u00D6': 'O',
  '\u00D8': 'O',
  '\u00D9': 'U',
  '\u00DA': 'U',
  '\u00DB': 'U',
  '\u00DC': 'U',
  '\u00DD': 'Y',
  '\u00DF': 'ss',
  '\u0153': 'oe',
  '\u0152': 'OE',
};

function toPdfAscii(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    const mapped = ASCII_TRANSLITERATIONS[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code === 9 || code === 10 || code === 13) {
      out += ' ';
    }
  }
  return out;
}

function pdfStringLiteral(input: string): string {
  const safe = toPdfAscii(input);
  let out = '(';
  for (let i = 0; i < safe.length; i += 1) {
    const ch = safe[i]!;
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return `${out})`;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function decodeBase64Pdf(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const payload = trimmed.startsWith(PDF_DATA_URL_PREFIX)
    ? trimmed.slice(PDF_DATA_URL_PREFIX.length)
    : trimmed;
  const clean = payload.replace(/\s+/g, '');
  if (clean.length < 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i) & 0xff;
    }
    if (
      bytes.length < 8 ||
      bytes[0] !== 0x25 || // %
      bytes[1] !== 0x50 || // P
      bytes[2] !== 0x44 || // D
      bytes[3] !== 0x46 || // F
      bytes[4] !== 0x2d // -
    ) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pure-TS Synchronous RFC 1950 / RFC 1951 Zlib Inflater (Zero Dependencies)
// ---------------------------------------------------------------------------

interface HuffmanTable {
  counts: Int32Array;
  symbols: Int32Array;
  maxBits: number;
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildHuffman(lengths: Int32Array, count: number): HuffmanTable | null {
  const counts = new Int32Array(16);
  let maxBits = 0;
  for (let i = 0; i < count; i += 1) {
    const len = lengths[i] ?? 0;
    if (len < 0 || len > 15) return null;
    if (len > 0) {
      counts[len] = (counts[len] ?? 0) + 1;
      if (len > maxBits) maxBits = len;
    }
  }
  const offsets = new Int32Array(16);
  let sum = 0;
  for (let bits = 1; bits <= 15; bits += 1) {
    offsets[bits] = sum;
    sum += counts[bits] ?? 0;
  }
  const symbols = new Int32Array(Math.max(1, sum));
  for (let sym = 0; sym < count; sym += 1) {
    const len = lengths[sym] ?? 0;
    if (len > 0) {
      const idx = offsets[len]!;
      symbols[idx] = sym;
      offsets[len] = idx + 1;
    }
  }
  return { counts, symbols, maxBits };
}

const FIXED_LIT_TABLE: HuffmanTable = (() => {
  const lengths = new Int32Array(288);
  for (let i = 0; i <= 143; i += 1) lengths[i] = 8;
  for (let i = 144; i <= 255; i += 1) lengths[i] = 9;
  for (let i = 256; i <= 279; i += 1) lengths[i] = 7;
  for (let i = 280; i <= 287; i += 1) lengths[i] = 8;
  return buildHuffman(lengths, 288)!;
})();

const FIXED_DIST_TABLE: HuffmanTable = (() => {
  const lengths = new Int32Array(32);
  lengths.fill(5);
  return buildHuffman(lengths, 32)!;
})();

function inflateRawSync(data: Uint8Array, startOffset: number): Uint8Array | null {
  let bytePos = startOffset;
  let bitBuf = 0;
  let bitCount = 0;

  const readBits = (n: number): number => {
    while (bitCount < n) {
      if (bytePos >= data.length) return -1;
      bitBuf |= (data[bytePos] ?? 0) << bitCount;
      bytePos += 1;
      bitCount += 8;
    }
    const val = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return val;
  };

  const decodeSym = (table: HuffmanTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len += 1) {
      const bit = readBits(1);
      if (bit < 0) return -1;
      code |= bit;
      const count = table.counts[len] ?? 0;
      if (code - count < first) {
        return table.symbols[index + (code - first)] ?? -1;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  };

  let out = new Uint8Array(Math.min(Math.max(data.length * 4, 256), MAX_INFLATE_BYTES));
  let outLen = 0;

  const ensureCapacity = (extra: number): boolean => {
    const needed = outLen + extra;
    if (needed > MAX_INFLATE_BYTES) return false;
    if (needed <= out.length) return true;
    let nextCap = out.length * 2;
    while (nextCap < needed) nextCap *= 2;
    if (nextCap > MAX_INFLATE_BYTES) nextCap = MAX_INFLATE_BYTES;
    const grown = new Uint8Array(nextCap);
    grown.set(out.subarray(0, outLen));
    out = grown;
    return true;
  };

  let isFinal = 0;
  while (isFinal === 0) {
    isFinal = readBits(1);
    const btype = readBits(2);
    if (isFinal < 0 || btype < 0 || btype === 3) return null;

    if (btype === 0) {
      bitBuf = 0;
      bitCount = 0;
      if (bytePos + 4 > data.length) return null;
      const len = (data[bytePos] ?? 0) | ((data[bytePos + 1] ?? 0) << 8);
      const nlen = (data[bytePos + 2] ?? 0) | ((data[bytePos + 3] ?? 0) << 8);
      bytePos += 4;
      if ((len ^ 0xffff) !== nlen) return null;
      if (bytePos + len > data.length) return null;
      if (!ensureCapacity(len)) return null;
      out.set(data.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bytePos += len;
      continue;
    }

    let litTable = FIXED_LIT_TABLE;
    let distTable = FIXED_DIST_TABLE;

    if (btype === 2) {
      const hlit = readBits(5);
      const hdist = readBits(5);
      const hclen = readBits(4);
      if (hlit < 0 || hdist < 0 || hclen < 0) return null;
      const numLit = hlit + 257;
      const numDist = hdist + 1;
      const numCodeLen = hclen + 4;
      if (numLit > 286 || numDist > 30) return null;

      const codeLens = new Int32Array(19);
      for (let i = 0; i < numCodeLen; i += 1) {
        const v = readBits(3);
        if (v < 0) return null;
        codeLens[CODE_LENGTH_ORDER[i]!] = v;
      }
      const codeLenTable = buildHuffman(codeLens, 19);
      if (!codeLenTable) return null;

      const combined = new Int32Array(numLit + numDist);
      let idx = 0;
      while (idx < combined.length) {
        const sym = decodeSym(codeLenTable);
        if (sym < 0) return null;
        if (sym < 16) {
          combined[idx] = sym;
          idx += 1;
        } else if (sym === 16) {
          if (idx === 0) return null;
          const rep = readBits(2);
          if (rep < 0) return null;
          const repeatCount = 3 + rep;
          const prev = combined[idx - 1] ?? 0;
          if (idx + repeatCount > combined.length) return null;
          for (let r = 0; r < repeatCount; r += 1) {
            combined[idx] = prev;
            idx += 1;
          }
        } else if (sym === 17) {
          const rep = readBits(3);
          if (rep < 0) return null;
          const repeatCount = 3 + rep;
          if (idx + repeatCount > combined.length) return null;
          idx += repeatCount;
        } else if (sym === 18) {
          const rep = readBits(7);
          if (rep < 0) return null;
          const repeatCount = 11 + rep;
          if (idx + repeatCount > combined.length) return null;
          idx += repeatCount;
        } else {
          return null;
        }
      }

      const builtLit = buildHuffman(combined.subarray(0, numLit), numLit);
      const builtDist = buildHuffman(combined.subarray(numLit, numLit + numDist), numDist);
      if (!builtLit || !builtDist) return null;
      litTable = builtLit;
      distTable = builtDist;
    }

    while (true) {
      const sym = decodeSym(litTable);
      if (sym < 0) return null;
      if (sym < 256) {
        if (!ensureCapacity(1)) return null;
        out[outLen] = sym;
        outLen += 1;
      } else if (sym === 256) {
        break;
      } else {
        const lenIdx = sym - 257;
        if (lenIdx < 0 || lenIdx >= LENGTH_BASE.length) return null;
        const extraLenBits = LENGTH_EXTRA[lenIdx]!;
        const extraLen = extraLenBits > 0 ? readBits(extraLenBits) : 0;
        if (extraLen < 0) return null;
        const matchLen = LENGTH_BASE[lenIdx]! + extraLen;

        const distSym = decodeSym(distTable);
        if (distSym < 0 || distSym >= DIST_BASE.length) return null;
        const extraDistBits = DIST_EXTRA[distSym]!;
        const extraDist = extraDistBits > 0 ? readBits(extraDistBits) : 0;
        if (extraDist < 0) return null;
        const distance = DIST_BASE[distSym]! + extraDist;
        if (distance <= 0 || distance > outLen) return null;

        if (!ensureCapacity(matchLen)) return null;
        for (let k = 0; k < matchLen; k += 1) {
          out[outLen] = out[outLen - distance] ?? 0;
          outLen += 1;
        }
      }
    }
  }

  return out.subarray(0, outLen);
}

function inflateZlibSync(stream: Uint8Array): Uint8Array | null {
  if (stream.length < 2) return null;
  const cmf = stream[0] ?? 0;
  const flg = stream[1] ?? 0;
  if ((cmf & 0x0f) !== 8) return null;
  if (((cmf << 8) | flg) % 31 !== 0) return null;
  if ((flg & 0x20) !== 0) return null; // Preset dictionary unsupported
  return inflateRawSync(stream, 2);
}

// ---------------------------------------------------------------------------
// Incremental PDF Parser & Forensic Stamper
// ---------------------------------------------------------------------------

function skipPdfSpace(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length) {
    if (source[cursor] === '%') {
      while (cursor < source.length && source[cursor] !== '\n') cursor += 1;
      continue;
    }
    if (!/\s/.test(source[cursor] ?? '')) break;
    cursor += 1;
  }
  return cursor;
}

function matchPdfString(source: string, index: number): number {
  let cursor = index + 1;
  let depth = 1;
  while (cursor < source.length && depth > 0) {
    if (source[cursor] === '\\') {
      cursor += 2;
      continue;
    }
    if (source[cursor] === '(') depth += 1;
    else if (source[cursor] === ')') depth -= 1;
    cursor += 1;
  }
  return depth === 0 ? cursor : -1;
}

function matchPdfDict(source: string, index: number): number {
  let cursor = index;
  let depth = 0;
  while (cursor < source.length) {
    if (source[cursor] === '%') {
      while (cursor < source.length && source[cursor] !== '\n') cursor += 1;
      continue;
    }
    if (source[cursor] === '(') {
      const end = matchPdfString(source, cursor);
      if (end < 0) return -1;
      cursor = end;
      continue;
    }
    if (source.startsWith('<<', cursor)) {
      depth += 1;
      cursor += 2;
      continue;
    }
    if (source.startsWith('>>', cursor)) {
      depth -= 1;
      cursor += 2;
      if (depth === 0) return cursor;
      continue;
    }
    if (source[cursor] === '<') {
      const end = source.indexOf('>', cursor + 1);
      if (end < 0) return -1;
      cursor = end + 1;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

function matchPdfArray(source: string, index: number): number {
  let cursor = index;
  let depth = 0;
  while (cursor < source.length) {
    if (source[cursor] === '%') {
      while (cursor < source.length && source[cursor] !== '\n') cursor += 1;
      continue;
    }
    if (source[cursor] === '(') {
      const end = matchPdfString(source, cursor);
      if (end < 0) return -1;
      cursor = end;
      continue;
    }
    if (source.startsWith('<<', cursor)) {
      const end = matchPdfDict(source, cursor);
      if (end < 0) return -1;
      cursor = end;
      continue;
    }
    if (source[cursor] === '<') {
      const end = source.indexOf('>', cursor + 1);
      if (end < 0) return -1;
      cursor = end + 1;
      continue;
    }
    if (source[cursor] === '[') {
      depth += 1;
      cursor += 1;
      continue;
    }
    if (source[cursor] === ']') {
      depth -= 1;
      cursor += 1;
      if (depth === 0) return cursor;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

function readPdfValue(source: string, index: number): { end: number; value: PdfValue } | null {
  const start = skipPdfSpace(source, index);
  if (start >= source.length) return null;
  if (source.startsWith('<<', start)) {
    const end = matchPdfDict(source, start);
    if (end < 0) return null;
    return {
      end,
      value: {
        kind: 'dict',
        raw: source.slice(start, end),
        inner: source.slice(start + 2, end - 2),
      },
    };
  }
  if (source[start] === '[') {
    const end = matchPdfArray(source, start);
    if (end < 0) return null;
    return {
      end,
      value: {
        kind: 'array',
        raw: source.slice(start, end),
        inner: source.slice(start + 1, end - 1),
      },
    };
  }
  if (source[start] === '(') {
    const end = matchPdfString(source, start);
    if (end < 0) return null;
    return { end, value: { kind: 'other', raw: source.slice(start, end), inner: '' } };
  }
  if (source[start] === '<') {
    const end = source.indexOf('>', start + 1);
    if (end < 0) return null;
    return { end: end + 1, value: { kind: 'other', raw: source.slice(start, end + 1), inner: '' } };
  }
  if (source[start] === '/') {
    let cursor = start + 1;
    while (cursor < source.length && !/[\s<>[\]/()]/.test(source[cursor] ?? '')) cursor += 1;
    return { end: cursor, value: { kind: 'name', raw: source.slice(start, cursor), inner: '' } };
  }
  const ref = /^(-?\d+)\s+(-?\d+)\s+R\b/.exec(source.slice(start));
  if (ref) return { end: start + ref[0].length, value: { kind: 'ref', raw: ref[0], inner: '' } };
  const number = /^-?\d+(?:\.\d+)?/.exec(source.slice(start));
  if (number) return { end: start + number[0].length, value: { kind: 'other', raw: number[0], inner: '' } };
  const kw = /^(?:true|false|null)\b/.exec(source.slice(start));
  if (kw) return { end: start + kw[0].length, value: { kind: 'other', raw: kw[0], inner: '' } };
  return null;
}

function topPdfValue(dict: string, key: string): PdfValue | null {
  const start = dict.indexOf('<<');
  if (start < 0) return null;
  const end = matchPdfDict(dict, start);
  if (end < 0) return null;
  let cursor = start + 2;
  while (cursor < end - 2) {
    cursor = skipPdfSpace(dict, cursor);
    if (dict[cursor] !== '/') break;
    let nameEnd = cursor + 1;
    while (nameEnd < dict.length && !/[\s<>[\]/()]/.test(dict[nameEnd] ?? '')) nameEnd += 1;
    const name = dict.slice(cursor, nameEnd);
    const read = readPdfValue(dict, nameEnd);
    if (!read) return null;
    if (name === key) return read.value;
    cursor = read.end;
  }
  return null;
}

function readLatin1(bytes: Uint8Array, start: number, end: number): string {
  const from = Math.max(0, start);
  const to = Math.min(bytes.length, end);
  let out = '';
  for (let i = from; i < to; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function lastIndexOfNeedle(bytes: Uint8Array, needle: string): number {
  const pattern = TEXT_ENCODER.encode(needle);
  outer: for (let i = bytes.length - pattern.length; i >= 0; i -= 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function readBigEndianInt(data: Uint8Array, offset: number, width: number): number {
  let val = 0;
  for (let i = 0; i < width; i += 1) {
    val = val * 256 + (data[offset + i] ?? 0);
  }
  return val;
}

function extractNumbers(raw: string): number[] {
  return (raw.match(/-?\d+(?:\.\d+)?/g) ?? []).map((item) => Number(item));
}

function applyPngPredictor(dict: string, data: Uint8Array): Uint8Array | null {
  const parms = topPdfValue(dict, '/DecodeParms');
  if (!parms) return data;
  const predictor = Number(topPdfValue(parms.raw, '/Predictor')?.raw ?? '1');
  if (!Number.isFinite(predictor) || predictor <= 1) return data;
  if (predictor < 10) return null;
  const columns = Number(topPdfValue(parms.raw, '/Columns')?.raw ?? '1');
  if (!Number.isInteger(columns) || columns <= 0) return null;

  const rows: Uint8Array[] = [];
  let previous = new Uint8Array(columns);
  let cursor = 0;
  while (cursor < data.length) {
    const algorithm = data[cursor] ?? 0;
    cursor += 1;
    if (cursor + columns > data.length) return null;
    const row = data.subarray(cursor, cursor + columns);
    cursor += columns;
    const out = new Uint8Array(columns);
    if (algorithm === 0) {
      out.set(row);
    } else if (algorithm === 1) {
      for (let col = 0; col < columns; col += 1) {
        out[col] = (row[col]! + (col > 0 ? out[col - 1]! : 0)) & 255;
      }
    } else if (algorithm === 2) {
      for (let col = 0; col < columns; col += 1) {
        out[col] = (row[col]! + previous[col]!) & 255;
      }
    } else if (algorithm === 3) {
      for (let col = 0; col < columns; col += 1) {
        const left = col > 0 ? out[col - 1]! : 0;
        out[col] = (row[col]! + Math.floor((left + previous[col]!) / 2)) & 255;
      }
    } else if (algorithm === 4) {
      for (let col = 0; col < columns; col += 1) {
        const left = col > 0 ? out[col - 1]! : 0;
        const up = previous[col]!;
        const upLeft = col > 0 ? previous[col - 1]! : 0;
        const est = left + up - upLeft;
        const pa = Math.abs(est - left);
        const pb = Math.abs(est - up);
        const pc = Math.abs(est - upLeft);
        const chosen = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        out[col] = (row[col]! + chosen) & 255;
      }
    } else {
      return null;
    }
    previous = out;
    rows.push(out);
  }
  return concatBytes(rows);
}

function decodePdfFlate(dict: string, stream: Uint8Array): Uint8Array | null {
  const filter = topPdfValue(dict, '/Filter');
  if (!filter) return stream;
  const raw = filter.raw;
  if (
    !raw.includes('/FlateDecode') ||
    raw.includes('/ASCII') ||
    raw.includes('/LZW') ||
    raw.includes('/DCT') ||
    raw.includes('/Crypt')
  ) {
    return null;
  }
  const inflated = inflateZlibSync(stream);
  if (!inflated) return null;
  return applyPngPredictor(dict, inflated);
}

function readPdfObject(
  bytes: Uint8Array,
  offset: number,
): { num: number; gen: number; body: string; stream: Uint8Array | null } | null {
  const head = readLatin1(bytes, offset, offset + 48);
  const match = /^\s*(\d+)\s+(\d+)\s+obj\b/.exec(head);
  if (!match) return null;
  const window = readLatin1(bytes, offset, Math.min(bytes.length, offset + 250_000));
  const dictAt = window.indexOf('<<', match[0].length);
  if (dictAt < 0) return null;
  const dictEnd = matchPdfDict(window, dictAt);
  if (dictEnd < 0) return null;
  const body = window.slice(dictAt, dictEnd);
  let stream: Uint8Array | null = null;
  if (/^\s*stream\b/.test(window.slice(dictEnd, dictEnd + 20))) {
    const length = topPdfValue(body, '/Length');
    if (!length || length.kind !== 'other') return null;
    const size = Number(length.raw);
    if (!Number.isInteger(size) || size < 0) return null;
    const token = window.indexOf('stream', dictEnd);
    let dataAt = offset + token + 'stream'.length;
    if (bytes[dataAt] === 13) dataAt += 1;
    if (bytes[dataAt] === 10) dataAt += 1;
    if (dataAt + size > bytes.length) return null;
    stream = bytes.subarray(dataAt, dataAt + size);
  }
  return { num: Number(match[1]), gen: Number(match[2]), body, stream };
}

function rememberXEntry(map: Map<number, XEntry>, objectNumber: number, entry: XEntry): void {
  if (!map.has(objectNumber)) map.set(objectNumber, entry);
}

function applyTrailerFields(
  dict: string,
  trailer: { root: string; prev: number | null; size: number; encrypt: boolean },
): void {
  const root = topPdfValue(dict, '/Root');
  if (!trailer.root && root?.kind === 'ref') trailer.root = root.raw;
  const prev = topPdfValue(dict, '/Prev');
  if (trailer.prev === null && prev?.kind === 'other') trailer.prev = Number(prev.raw);
  const size = topPdfValue(dict, '/Size');
  if (size?.kind === 'other') trailer.size = Math.max(trailer.size, Number(size.raw));
  if (topPdfValue(dict, '/Encrypt')) trailer.encrypt = true;
}

function parseClassicXref(
  text: string,
  map: Map<number, XEntry>,
  trailer: { root: string; prev: number | null; size: number; encrypt: boolean },
): boolean {
  let cursor = skipPdfSpace(text, text.startsWith('xref') ? 4 : 0);
  while (cursor < text.length) {
    cursor = skipPdfSpace(text, cursor);
    if (text.startsWith('trailer', cursor)) {
      const dictAt = text.indexOf('<<', cursor);
      if (dictAt < 0) return false;
      const dictEnd = matchPdfDict(text, dictAt);
      if (dictEnd < 0) return false;
      applyTrailerFields(text.slice(dictAt, dictEnd), trailer);
      return Boolean(trailer.root);
    }
    const header = /^(\d+)\s+(\d+)/.exec(text.slice(cursor));
    if (!header) return false;
    let objectNumber = Number(header[1]);
    const count = Number(header[2]);
    cursor += header[0].length;
    for (let i = 0; i < count; i += 1) {
      const line = /\s*(\d{1,10})\s+(\d{1,5})\s+([nf])/.exec(text.slice(cursor));
      if (!line) return false;
      rememberXEntry(map, objectNumber, {
        type: line[3] === 'n' ? 1 : 0,
        offset: Number(line[1]),
        gen: Number(line[2]),
      });
      objectNumber += 1;
      cursor += line[0].length;
    }
  }
  return false;
}

function parseXrefStream(
  bytes: Uint8Array,
  offset: number,
  map: Map<number, XEntry>,
  trailer: { root: string; prev: number | null; size: number; encrypt: boolean },
): boolean {
  const object = readPdfObject(bytes, offset);
  if (!object?.stream) return false;
  applyTrailerFields(object.body, trailer);
  const widths = extractNumbers(topPdfValue(object.body, '/W')?.raw ?? '');
  if (widths.length < 3) return false;
  const size = Number(topPdfValue(object.body, '/Size')?.raw ?? '0');
  const index = extractNumbers(topPdfValue(object.body, '/Index')?.raw ?? '');
  const ranges = index.length >= 2 ? index : [0, size];
  const data = decodePdfFlate(object.body, object.stream);
  if (!data) return false;

  const w0 = widths[0]!;
  const w1 = widths[1]!;
  const w2 = widths[2]!;
  const rowWidth = w0 + w1 + w2;
  if (rowWidth <= 0) return false;

  let cursor = 0;
  for (let pair = 0; pair + 1 < ranges.length; pair += 2) {
    let objectNumber = ranges[pair] ?? 0;
    const count = ranges[pair + 1] ?? 0;
    for (let entry = 0; entry < count; entry += 1) {
      if (cursor + rowWidth > data.length) return false;
      const type = w0 === 0 ? 1 : readBigEndianInt(data, cursor, w0);
      const field2 = readBigEndianInt(data, cursor + w0, w1);
      const field3 = readBigEndianInt(data, cursor + w0 + w1, w2);
      cursor += rowWidth;
      if (type === 0) rememberXEntry(map, objectNumber, { type: 0, offset: 0, gen: field3 });
      else if (type === 1) rememberXEntry(map, objectNumber, { type: 1, offset: field2, gen: field3 });
      else if (type === 2) {
        rememberXEntry(map, objectNumber, {
          type: 2,
          offset: 0,
          gen: 0,
          stream: field2,
          index: field3,
        });
      }
      objectNumber += 1;
    }
  }
  return Boolean(trailer.root);
}

function parseXrefAt(
  bytes: Uint8Array,
  offset: number,
  map: Map<number, XEntry>,
  trailer: { root: string; prev: number | null; size: number; encrypt: boolean },
): boolean {
  const head = readLatin1(bytes, offset, offset + 16);
  if (/^\s*xref\b/.test(head)) {
    const text = readLatin1(bytes, offset, Math.min(bytes.length, offset + 8_000_000));
    return parseClassicXref(text, map, trailer);
  }
  return parseXrefStream(bytes, offset, map, trailer);
}

function parsePdfStructure(bytes: Uint8Array): ParsedPdf | null {
  const marker = lastIndexOfNeedle(bytes, 'startxref');
  if (marker < 0) return null;
  const tail = readLatin1(bytes, marker, Math.min(bytes.length, marker + 64));
  const start = /startxref\s+(\d+)/.exec(tail);
  if (!start) return null;
  const map = new Map<number, XEntry>();
  const trailer = { root: '', prev: null as number | null, size: 0, encrypt: false };
  let offset = Number(start[1]);
  const firstOffset = offset;
  const seen = new Set<number>();

  while (!seen.has(offset)) {
    seen.add(offset);
    const before = trailer.prev;
    if (!parseXrefAt(bytes, offset, map, trailer)) return null;
    if (trailer.encrypt) return null;
    if (trailer.prev === null || trailer.prev === before) break;
    offset = trailer.prev;
  }

  if (!trailer.root) return null;
  let maxNum = 0;
  for (const num of map.keys()) maxNum = Math.max(maxNum, num);
  return {
    root: trailer.root,
    xrefOffset: firstOffset,
    size: Math.max(trailer.size, maxNum + 1),
    maxNum,
    map,
  };
}

function loadObjectStreamBodies(
  bytes: Uint8Array,
  map: Map<number, XEntry>,
  streamNumber: number,
  cache: Map<number, Map<number, string>>,
): Map<number, string> | null {
  const cached = cache.get(streamNumber);
  if (cached) return cached;
  const entry = map.get(streamNumber);
  if (!entry || entry.type !== 1) return null;
  const object = readPdfObject(bytes, entry.offset);
  if (!object?.stream || topPdfValue(object.body, '/Type')?.raw !== '/ObjStm') return null;
  const count = Number(topPdfValue(object.body, '/N')?.raw);
  const first = Number(topPdfValue(object.body, '/First')?.raw);
  if (!Number.isInteger(count) || !Number.isInteger(first) || count < 0 || first < 0) return null;
  const data = decodePdfFlate(object.body, object.stream);
  if (!data) return null;

  const header = readLatin1(data, 0, first).trim().split(/\s+/);
  const bodies = new Map<number, string>();
  for (let i = 0; i < count; i += 1) {
    const objectNumber = Number(header[i * 2]);
    const start = first + Number(header[i * 2 + 1]);
    const end = i + 1 < count ? first + Number(header[(i + 1) * 2 + 1]) : data.length;
    if (
      !Number.isInteger(objectNumber) ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      end < start
    ) {
      return null;
    }
    bodies.set(objectNumber, readLatin1(data, start, end));
  }
  cache.set(streamNumber, bodies);
  return bodies;
}

function loadPdfObjectBody(
  bytes: Uint8Array,
  map: Map<number, XEntry>,
  objectNumber: number,
  cache: Map<number, Map<number, string>>,
): string | null {
  const entry = map.get(objectNumber);
  if (!entry || entry.type === 0) return null;
  if (entry.type === 1) return readPdfObject(bytes, entry.offset)?.body ?? null;
  if (entry.stream === undefined || entry.index === undefined) return null;
  const bodies = loadObjectStreamBodies(bytes, map, entry.stream, cache);
  return bodies?.get(objectNumber) ?? null;
}

function extractRefNumbers(raw: string): number[] {
  return [...raw.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
}

function parseMediaBox(body: string): [number, number, number, number] | null {
  const box = topPdfValue(body, '/MediaBox');
  if (!box) return null;
  const nums = extractNumbers(box.raw);
  if (nums.length < 4) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function collectPdfPages(
  bytes: Uint8Array,
  parsed: ParsedPdf,
  cache: Map<number, Map<number, string>>,
): Array<{ num: number; body: string; box: [number, number, number, number] }> {
  const rootRef = /^(\d+)\s+\d+\s+R$/.exec(parsed.root.trim());
  if (!rootRef) return [];
  const catalog = loadPdfObjectBody(bytes, parsed.map, Number(rootRef[1]), cache);
  const pagesRef = catalog ? topPdfValue(catalog, '/Pages') : null;
  const start =
    pagesRef?.kind === 'ref' ? Number(/^(\d+)/.exec(pagesRef.raw)?.[1]) : Number.NaN;
  if (!Number.isInteger(start)) return [];

  const pages: Array<{ num: number; body: string; box: [number, number, number, number] }> = [];
  const seen = new Set<number>();

  function walk(objectNumber: number, inheritedBox: [number, number, number, number]): void {
    if (seen.has(objectNumber)) return;
    seen.add(objectNumber);
    const body = loadPdfObjectBody(bytes, parsed.map, objectNumber, cache);
    if (!body) return;
    const activeBox = parseMediaBox(body) ?? inheritedBox;
    const kids = topPdfValue(body, '/Kids');
    if (kids?.kind === 'array') {
      for (const child of extractRefNumbers(kids.raw)) {
        walk(child, activeBox);
      }
      return;
    }
    const type = topPdfValue(body, '/Type')?.raw;
    if (type === '/Page' || topPdfValue(body, '/Contents') || topPdfValue(body, '/MediaBox')) {
      pages.push({ num: objectNumber, body, box: activeBox });
    }
  }

  walk(start, [0, 0, 612, 792]);
  return pages;
}

function replaceUniqueSubstring(source: string, current: string, next: string): string | null {
  const index = source.indexOf(current);
  if (index < 0 || source.indexOf(current, index + current.length) >= 0) return null;
  return `${source.slice(0, index)}${next}${source.slice(index + current.length)}`;
}

function buildIncrementalStampStream(
  info: IncrementalStampInfo,
  box: [number, number, number, number],
  pageIndex: number,
  totalPages: number,
): string {
  const x0 = box[0];
  const y0 = box[1];
  const width = Math.max(240, box[2] - box[0]);
  const height = Math.max(180, box[3] - box[1]);

  const statusUpper = toPdfAscii(info.status).toUpperCase() || 'ACTIVE';
  const envLabel = toPdfAscii(info.envelopeId).slice(0, 48);
  const counterpartyLabel = toPdfAscii(info.counterparty).slice(0, 44);
  const docHashShort = toPdfAscii(info.documentSha256).slice(0, 24);
  const sealHashShort = info.sealedSha256
    ? `${toPdfAscii(info.sealedSha256).slice(0, 24)}...`
    : 'PENDING';

  const line1 = `ELEPHANT SIGN | RAIN E-SIGNATURE VERIFIED | ENVELOPE: ${envLabel} | STATUS: ${statusUpper} | PAGE ${pageIndex + 1}/${totalPages}`;
  const line2 = `DOC SHA-256: ${docHashShort}... | SEAL SHA-256: ${sealHashShort} | COUNTERPARTY: ${counterpartyLabel}`;
  const watermark = `ELEPHANT SIGN VERIFIED (${statusUpper}) - ${envLabel}`;

  const bannerH = 26;
  const bannerY = y0 + 6;
  const marginX = x0 + 18;
  const bannerW = Math.max(180, width - 36);
  const wmX = Math.round(x0 + width * 0.14);
  const wmY = Math.round(y0 + height * 0.44);

  const commands = [
    'q',
    // Subtle light-gray diagonal forensic watermark
    'BT',
    '/ElephantSignF 16 Tf',
    '0.84 0.87 0.86 rg',
    `0.90 0.43 -0.43 0.90 ${wmX} ${wmY} Tm`,
    `${pdfStringLiteral(watermark)} Tj`,
    'ET',
    // Deep Slate forensic verification footer banner with Rain Lime top edge
    '0.086 0.137 0.165 rg',
    `${marginX.toFixed(1)} ${bannerY.toFixed(1)} ${bannerW.toFixed(1)} ${bannerH} re f`,
    '0.780 0.875 0.306 rg',
    `${marginX.toFixed(1)} ${(bannerY + bannerH - 2).toFixed(1)} ${bannerW.toFixed(1)} 2 re f`,
    'BT',
    '/ElephantSignF 6.5 Tf',
    '0.780 0.875 0.306 rg',
    `1 0 0 1 ${(marginX + 8).toFixed(1)} ${(bannerY + 14.5).toFixed(1)} Tm`,
    `${pdfStringLiteral(line1)} Tj`,
    'ET',
    'BT',
    '/ElephantSignF 6.0 Tf',
    '0.914 0.933 0.918 rg',
    `1 0 0 1 ${(marginX + 8).toFixed(1)} ${(bannerY + 5.5).toFixed(1)} Tm`,
    `${pdfStringLiteral(line2)} Tj`,
    'ET',
    'Q',
    '',
  ].join('\n');

  const byteLen = TEXT_ENCODER.encode(commands).length;
  return `<< /Length ${byteLen} >>\nstream\n${commands}endstream`;
}

function rewritePageForStamp(
  pageBody: string,
  fontRef: string,
  contentRef: string,
  bytes: Uint8Array,
  parsed: ParsedPdf,
  cache: Map<number, Map<number, string>>,
): string | null {
  let body = pageBody;
  const resources = topPdfValue(body, '/Resources');

  const injectFontIntoResourcesDict = (resRaw: string): string | null => {
    const font = topPdfValue(resRaw, '/Font');
    if (!font) {
      return resRaw.replace('<<', `<< /Font << /ElephantSignF ${fontRef} >> `);
    }
    if (font.kind === 'dict') {
      const nextFont = font.raw.replace('<<', `<< /ElephantSignF ${fontRef} `);
      return replaceUniqueSubstring(resRaw, font.raw, nextFont);
    }
    if (font.kind === 'ref') {
      const refMatch = /^(\d+)\s+\d+\s+R$/.exec(font.raw.trim());
      if (!refMatch) return null;
      const loadedFontDict = loadPdfObjectBody(bytes, parsed.map, Number(refMatch[1]), cache);
      if (!loadedFontDict || !loadedFontDict.trim().startsWith('<<')) return null;
      const inlinedFont = loadedFontDict.trim().replace('<<', `<< /ElephantSignF ${fontRef} `);
      return replaceUniqueSubstring(resRaw, font.raw, inlinedFont);
    }
    return null;
  };

  if (!resources) {
    const end = matchPdfDict(body, body.indexOf('<<'));
    if (end < 0) return null;
    body = `${body.slice(0, end - 2)} /Resources << /Font << /ElephantSignF ${fontRef} >> >> ${body.slice(end - 2)}`;
  } else if (resources.kind === 'dict') {
    const nextRes = injectFontIntoResourcesDict(resources.raw);
    if (!nextRes) return null;
    const replaced = replaceUniqueSubstring(body, resources.raw, nextRes);
    if (!replaced) return null;
    body = replaced;
  } else if (resources.kind === 'ref') {
    const refMatch = /^(\d+)\s+\d+\s+R$/.exec(resources.raw.trim());
    if (!refMatch) return null;
    const loadedRes = loadPdfObjectBody(bytes, parsed.map, Number(refMatch[1]), cache);
    if (!loadedRes || !loadedRes.trim().startsWith('<<')) return null;
    const nextRes = injectFontIntoResourcesDict(loadedRes.trim());
    if (!nextRes) return null;
    const replaced = replaceUniqueSubstring(body, resources.raw, nextRes);
    if (!replaced) return null;
    body = replaced;
  } else {
    return null;
  }

  const contents = topPdfValue(body, '/Contents');
  if (!contents) {
    const end = matchPdfDict(body, body.indexOf('<<'));
    if (end < 0) return null;
    return `${body.slice(0, end - 2)} /Contents ${contentRef} ${body.slice(end - 2)}`;
  }
  if (contents.kind === 'array') {
    const next = contents.raw.replace(/\]$/, ` ${contentRef}]`);
    return replaceUniqueSubstring(body, contents.raw, next);
  }
  if (contents.kind === 'ref') {
    return replaceUniqueSubstring(body, contents.raw, `[ ${contents.raw} ${contentRef} ]`);
  }
  return null;
}

/**
 * Appends an Elephant Sign forensic verification banner and subtle watermark directly onto
 * an existing `%PDF-` document via an incremental update without mutating original bytes.
 * Returns `null` if the PDF is encrypted, malformed, or uses unsupported object encoding.
 */
export function stampPdfIncremental(
  bytes: Uint8Array,
  info: IncrementalStampInfo,
): Uint8Array | null {
  if (bytes.length < 32) return null;
  const parsed = parsePdfStructure(bytes);
  if (!parsed) return null;
  const cache = new Map<number, Map<number, string>>();
  const pages = collectPdfPages(bytes, parsed, cache);
  if (pages.length === 0) return null;

  let nextObjNum = parsed.maxNum + 1;
  const fontNum = nextObjNum;
  nextObjNum += 1;

  const objects: Array<{ num: number; body: string }> = [
    {
      num: fontNum,
      body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    },
  ];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    const contentNum = nextObjNum;
    nextObjNum += 1;
    const streamObj = buildIncrementalStampStream(info, page.box, i, pages.length);
    const rewritten = rewritePageForStamp(
      page.body.trim(),
      `${fontNum} 0 R`,
      `${contentNum} 0 R`,
      bytes,
      parsed,
      cache,
    );
    if (!rewritten) return null;
    objects.push({ num: contentNum, body: streamObj });
    objects.push({ num: page.num, body: rewritten.trim() });
  }

  const parts: Uint8Array[] = [bytes];
  if (bytes[bytes.length - 1] !== 10) {
    parts.push(TEXT_ENCODER.encode('\n'));
  }

  let cursor = parts.reduce((sum, part) => sum + part.length, 0);
  const placed: Array<{ num: number; offset: number }> = [];

  for (const obj of objects) {
    const serialized = `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
    placed.push({ num: obj.num, offset: cursor });
    const encoded = TEXT_ENCODER.encode(serialized);
    parts.push(encoded);
    cursor += encoded.length;
  }

  placed.sort((a, b) => a.num - b.num);
  const xrefAt = cursor;
  let xref = 'xref\n';
  let idx = 0;
  while (idx < placed.length) {
    let end = idx + 1;
    while (end < placed.length && placed[end]!.num === placed[end - 1]!.num + 1) end += 1;
    xref += `${placed[idx]!.num} ${end - idx}\n`;
    for (let k = idx; k < end; k += 1) {
      xref += `${String(placed[k]!.offset).padStart(10, '0')} 00000 n \n`;
    }
    idx = end;
  }

  const totalSize = Math.max(parsed.size, ...objects.map((o) => o.num + 1));
  xref += `trailer\n<< /Size ${totalSize} /Prev ${parsed.xrefOffset} /Root ${parsed.root} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  parts.push(TEXT_ENCODER.encode(xref));
  return concatBytes(parts);
}

// ---------------------------------------------------------------------------
// Multi-Page Vector %PDF-1.4 Agreement & Certificate Generator
// ---------------------------------------------------------------------------

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_X = 46;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const FOOTER_LIMIT_Y = 58;

type PdfFontKey = 'F1' | 'F2' | 'F3' | 'F4';

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function wrapTextLines(rawText: string, maxChars: number): string[] {
  const text = toPdfAscii(rawText).replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const limit = Math.max(12, maxChars);
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  const pushLongWord = (word: string): void => {
    let offset = 0;
    while (offset < word.length) {
      lines.push(word.slice(offset, offset + limit));
      offset += limit;
    }
  };

  for (const word of words) {
    if (!current) {
      if (word.length <= limit) {
        current = word;
      } else {
        pushLongWord(word);
      }
      continue;
    }
    if (current.length + 1 + word.length <= limit) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length <= limit) {
        current = word;
      } else {
        current = '';
        pushLongWord(word);
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

class PageStreamBuilder {
  private readonly ops: string[] = [];

  rectFill(x: number, y: number, w: number, h: number, rgb: string): void {
    this.ops.push(`${rgb} rg`, `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
  }

  rectStroke(x: number, y: number, w: number, h: number, rgb: string, lineWidth = 0.75): void {
    this.ops.push(
      `${lineWidth.toFixed(2)} w`,
      `${rgb} RG`,
      `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`,
    );
  }

  hLine(x1: number, x2: number, y: number, rgb: string, lineWidth = 0.6): void {
    this.ops.push(
      `${lineWidth.toFixed(2)} w`,
      `${rgb} RG`,
      `${x1.toFixed(1)} ${y.toFixed(1)} m ${x2.toFixed(1)} ${y.toFixed(1)} l S`,
    );
  }

  text(
    x: number,
    y: number,
    str: string,
    opts: { font?: PdfFontKey; size?: number; rgb?: string } = {},
  ): void {
    const font = opts.font ?? 'F1';
    const size = opts.size ?? 10;
    const rgb = opts.rgb ?? '0.086 0.137 0.165';
    this.ops.push(
      'BT',
      `/${font} ${size.toFixed(1)} Tf`,
      `${rgb} rg`,
      `1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm`,
      `${pdfStringLiteral(str)} Tj`,
      'ET',
    );
  }

  build(): string {
    return `${this.ops.join('\n')}\n`;
  }
}

const SLATE_DARK = '0.086 0.137 0.165';
const SLATE_BODY = '0.141 0.220 0.263';
const SLATE_MUTED = '0.357 0.420 0.439';
const RAIN_LIME = '0.780 0.875 0.306';
const SURFACE_SAGE = '0.933 0.949 0.937';
const SURFACE_LIME_TINT = '0.933 0.961 0.780';
const BORDER_SAGE = '0.800 0.835 0.816';
const WHITE = '1 1 1';

function drawContinuationHeader(page: PageStreamBuilder, title: string, sectionTag: string): number {
  page.rectFill(0, PAGE_H - 42, PAGE_W, 42, SLATE_DARK);
  page.rectFill(0, PAGE_H - 45, PAGE_W, 3, RAIN_LIME);
  page.text(MARGIN_X, PAGE_H - 25, `RAIN ENTERPRISE  |  ELEPHANT SIGN`, {
    font: 'F2',
    size: 8.5,
    rgb: RAIN_LIME,
  });
  page.text(MARGIN_X + 215, PAGE_H - 25, toPdfAscii(title).slice(0, 52), {
    font: 'F1',
    size: 8.5,
    rgb: WHITE,
  });
  page.text(PAGE_W - MARGIN_X - 82, PAGE_H - 25, sectionTag, {
    font: 'F3',
    size: 7.5,
    rgb: RAIN_LIME,
  });
  return PAGE_H - 68;
}

function drawPageFooter(
  page: PageStreamBuilder,
  envelopeId: string,
  documentSha256: string,
  pageNumber: number,
  totalPages: number,
): void {
  page.hLine(MARGIN_X, PAGE_W - MARGIN_X, 42, BORDER_SAGE, 0.75);
  page.text(
    MARGIN_X,
    28,
    `Elephant Sign Tamper-Evident PDF  |  Envelope ${toPdfAscii(envelopeId)}  |  Doc SHA-256 ${toPdfAscii(documentSha256).slice(0, 20)}...`,
    { font: 'F3', size: 7, rgb: SLATE_MUTED },
  );
  page.text(PAGE_W - MARGIN_X - 64, 28, `Page ${pageNumber} of ${totalPages}`, {
    font: 'F2',
    size: 7.5,
    rgb: SLATE_DARK,
  });
}

function generateAgreementAndCertificatePdf(input: SealedAgreementPdfInput): Uint8Array {
  const pages: PageStreamBuilder[] = [];
  const statusUpper = toPdfAscii(input.status || 'draft').toUpperCase();
  const safeTitle = toPdfAscii(input.title || 'Rain Enterprise Agreement');
  const safeCounterparty = toPdfAscii(input.counterparty || 'Counterparty Organization');
  const safeEnvelopeId = toPdfAscii(input.envelopeId || 'env_unknown');
  const safeDocSha = toPdfAscii(input.documentSha256 || 'uncomputed');
  const safeSealSha = input.sealedSha256 ? toPdfAscii(input.sealedSha256) : null;

  // --- Page 1: Agreement Cover Header + Metadata Card + Wrapped Clauses ---
  let page = new PageStreamBuilder();
  pages.push(page);

  // Top Header Banner
  page.rectFill(0, PAGE_H - 76, PAGE_W, 76, SLATE_DARK);
  page.rectFill(0, PAGE_H - 80, PAGE_W, 4, RAIN_LIME);
  page.text(MARGIN_X, PAGE_H - 32, 'RAIN ENTERPRISE  |  ELEPHANT SIGN', {
    font: 'F3',
    size: 9,
    rgb: RAIN_LIME,
  });
  page.text(MARGIN_X, PAGE_H - 54, 'Executed Electronic Agreement & Verification Record', {
    font: 'F2',
    size: 14,
    rgb: WHITE,
  });

  // Status Pill in top-right of banner
  const badgeW = 94;
  page.rectFill(PAGE_W - MARGIN_X - badgeW, PAGE_H - 55, badgeW, 22, RAIN_LIME);
  page.text(PAGE_W - MARGIN_X - badgeW + 12, PAGE_H - 47, statusUpper.slice(0, 12), {
    font: 'F2',
    size: 9,
    rgb: SLATE_DARK,
  });

  // Metadata Box
  const titleLines = wrapTextLines(safeTitle, 64).slice(0, 2);
  const metaBoxH = safeSealSha ? 104 + (titleLines.length - 1) * 16 : 88 + (titleLines.length - 1) * 16;
  const metaBoxTop = PAGE_H - 96;
  const metaBoxBottom = metaBoxTop - metaBoxH;
  page.rectFill(MARGIN_X, metaBoxBottom, CONTENT_W, metaBoxH, SURFACE_SAGE);
  page.rectStroke(MARGIN_X, metaBoxBottom, CONTENT_W, metaBoxH, BORDER_SAGE, 0.8);

  let y = metaBoxTop - 20;
  for (const tLine of titleLines) {
    page.text(MARGIN_X + 14, y, tLine, { font: 'F2', size: 13.5, rgb: SLATE_DARK });
    y -= 16;
  }
  y -= 2;
  page.text(
    MARGIN_X + 14,
    y,
    `Counterparty: ${safeCounterparty.slice(0, 44)}   |   Envelope ID: ${safeEnvelopeId.slice(0, 32)}`,
    { font: 'F1', size: 8.8, rgb: SLATE_BODY },
  );
  y -= 15;
  page.text(MARGIN_X + 14, y, `Document SHA-256: ${safeDocSha}`, {
    font: 'F3',
    size: 7.4,
    rgb: SLATE_MUTED,
  });
  if (safeSealSha) {
    y -= 13;
    page.text(MARGIN_X + 14, y, `Sealed SHA-256:   ${safeSealSha}`, {
      font: 'F3',
      size: 7.4,
      rgb: SLATE_DARK,
    });
  }

  y = metaBoxBottom - 22;

  const ensureAgreementSpace = (neededHeight: number): void => {
    if (y - neededHeight < FOOTER_LIMIT_Y) {
      page = new PageStreamBuilder();
      pages.push(page);
      y = drawContinuationHeader(page, safeTitle, 'AGREEMENT');
    }
  };

  // Parse and render Markdown agreement body
  const rawLines = (input.bodyMarkdown || '').replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      y -= 8;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      const heading = stripInlineMarkdown(trimmed.slice(2));
      const wrapped = wrapTextLines(heading, 66);
      ensureAgreementSpace(wrapped.length * 16 + 10);
      y -= 4;
      for (const line of wrapped) {
        page.text(MARGIN_X, y, line, { font: 'F2', size: 12.5, rgb: SLATE_DARK });
        y -= 16;
      }
      page.hLine(MARGIN_X, PAGE_W - MARGIN_X, y + 6, BORDER_SAGE, 0.5);
      y -= 6;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      const heading = stripInlineMarkdown(trimmed.slice(3));
      const wrapped = wrapTextLines(heading, 76);
      ensureAgreementSpace(wrapped.length * 14 + 10);
      y -= 6;
      for (const line of wrapped) {
        page.text(MARGIN_X, y, line, { font: 'F2', size: 10.8, rgb: SLATE_DARK });
        y -= 14;
      }
      y -= 2;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      const heading = stripInlineMarkdown(trimmed.slice(4));
      const wrapped = wrapTextLines(heading, 82);
      ensureAgreementSpace(wrapped.length * 13 + 6);
      y -= 4;
      for (const line of wrapped) {
        page.text(MARGIN_X, y, line, { font: 'F2', size: 9.8, rgb: SLATE_BODY });
        y -= 13;
      }
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const bulletText = stripInlineMarkdown(trimmed.slice(2));
      const wrapped = wrapTextLines(bulletText, 86);
      ensureAgreementSpace(wrapped.length * 12.5 + 4);
      for (let idx = 0; idx < wrapped.length; idx += 1) {
        const prefix = idx === 0 ? '- ' : '  ';
        page.text(MARGIN_X + 10, y, `${prefix}${wrapped[idx]!}`, {
          font: 'F1',
          size: 9.2,
          rgb: SLATE_BODY,
        });
        y -= 12.5;
      }
      y -= 2;
      continue;
    }

    const paragraph = stripInlineMarkdown(trimmed);
    const wrapped = wrapTextLines(paragraph, 92);
    for (const line of wrapped) {
      ensureAgreementSpace(13);
      page.text(MARGIN_X, y, line, { font: 'F1', size: 9.2, rgb: SLATE_BODY });
      y -= 12.5;
    }
    y -= 3;
  }

  // --- Final Page(s): Elephant Sign Certificate of Completion ---
  page = new PageStreamBuilder();
  pages.push(page);

  page.rectFill(0, PAGE_H - 86, PAGE_W, 86, SLATE_DARK);
  page.rectFill(0, PAGE_H - 90, PAGE_W, 4, RAIN_LIME);
  page.text(MARGIN_X, PAGE_H - 28, 'RAIN E-SIGNATURE AUTHORITY  |  CRYPTOGRAPHIC EXECUTION PROOF', {
    font: 'F3',
    size: 8.5,
    rgb: RAIN_LIME,
  });
  page.text(MARGIN_X, PAGE_H - 52, 'Elephant Sign Certificate of Completion', {
    font: 'F2',
    size: 16.5,
    rgb: WHITE,
  });
  page.text(
    MARGIN_X,
    PAGE_H - 70,
    'Compliance Standard: EU eIDAS (Regulation 910/2014) & US ESIGN Act (15 U.S.C. 7001)',
    { font: 'F1', size: 8.2, rgb: '0.88 0.91 0.89' },
  );

  // Seal Verification Summary Card
  const certSummaryH = 98;
  const certSummaryTop = PAGE_H - 106;
  const certSummaryBottom = certSummaryTop - certSummaryH;
  page.rectFill(
    MARGIN_X,
    certSummaryBottom,
    CONTENT_W,
    certSummaryH,
    safeSealSha ? SURFACE_LIME_TINT : SURFACE_SAGE,
  );
  page.rectStroke(MARGIN_X, certSummaryBottom, CONTENT_W, certSummaryH, SLATE_DARK, 0.9);

  let cy = certSummaryTop - 18;
  page.text(MARGIN_X + 12, cy, `Agreement: ${safeTitle.slice(0, 74)}`, {
    font: 'F2',
    size: 9.8,
    rgb: SLATE_DARK,
  });
  cy -= 14;
  page.text(
    MARGIN_X + 12,
    cy,
    `Envelope ID: ${safeEnvelopeId}   |   Counterparty: ${safeCounterparty.slice(0, 32)}   |   Status: ${statusUpper}`,
    { font: 'F1', size: 8.5, rgb: SLATE_BODY },
  );
  cy -= 16;
  page.text(MARGIN_X + 12, cy, 'DOCUMENT SHA-256 FINGERPRINT', {
    font: 'F2',
    size: 7.2,
    rgb: SLATE_MUTED,
  });
  cy -= 11;
  page.text(MARGIN_X + 12, cy, safeDocSha, { font: 'F3', size: 7.8, rgb: SLATE_DARK });
  cy -= 14;
  page.text(MARGIN_X + 12, cy, 'SEALED COMPLETION SHA-256 HASH', {
    font: 'F2',
    size: 7.2,
    rgb: SLATE_MUTED,
  });
  cy -= 11;
  page.text(
    MARGIN_X + 12,
    cy,
    safeSealSha ?? 'Pending final execution by all required signatories',
    { font: 'F3', size: 7.8, rgb: SLATE_DARK },
  );

  y = certSummaryBottom - 22;

  const ensureCertSpace = (neededHeight: number): void => {
    if (y - neededHeight < FOOTER_LIMIT_Y) {
      page = new PageStreamBuilder();
      pages.push(page);
      y = drawContinuationHeader(page, safeTitle, 'CERTIFICATE');
    }
  };

  // Signatories Section
  page.text(MARGIN_X, y, `SIGNATORIES & ELECTRONIC EXECUTION EVIDENCE (${input.signers.length})`, {
    font: 'F2',
    size: 9.5,
    rgb: SLATE_DARK,
  });
  y -= 6;
  page.hLine(MARGIN_X, PAGE_W - MARGIN_X, y, SLATE_DARK, 0.8);
  y -= 12;

  if (input.signers.length === 0) {
    page.text(MARGIN_X, y, 'No signatories assigned to this envelope.', {
      font: 'F4',
      size: 8.8,
      rgb: SLATE_MUTED,
    });
    y -= 18;
  } else {
    for (const signer of input.signers) {
      const cardH = 60;
      ensureCertSpace(cardH + 8);
      const cardBottom = y - cardH;
      page.rectFill(MARGIN_X, cardBottom, CONTENT_W, cardH, SURFACE_SAGE);
      page.rectStroke(MARGIN_X, cardBottom, CONTENT_W, cardH, BORDER_SAGE, 0.7);

      const sName = toPdfAscii(signer.name || 'Signatory');
      const sRole = toPdfAscii(signer.role || 'Authorized Signatory');
      const sEmail = toPdfAscii(signer.email || 'redacted');
      const sStatus = toPdfAscii(signer.status || 'pending').toUpperCase();
      const sTime = toPdfAscii(signer.signedAt || 'Pending');
      const sIp = toPdfAscii(signer.ipPrefix || 'Protected');
      const sMark = toPdfAscii(
        signer.signatureText || (sStatus === 'SIGNED' ? `/s/ ${sName}` : 'Pending signature'),
      );

      page.text(MARGIN_X + 10, y - 15, `${sName}  (${sRole})`, {
        font: 'F2',
        size: 9.5,
        rgb: SLATE_DARK,
      });
      page.text(PAGE_W - MARGIN_X - 72, y - 15, sStatus.slice(0, 12), {
        font: 'F2',
        size: 8.2,
        rgb: SLATE_DARK,
      });
      page.text(MARGIN_X + 10, y - 28, `Email: ${sEmail}   |   IP Prefix: ${sIp}`, {
        font: 'F3',
        size: 7.6,
        rgb: SLATE_MUTED,
      });
      page.text(MARGIN_X + 10, y - 40, `Signed At: ${sTime}`, {
        font: 'F1',
        size: 8.2,
        rgb: SLATE_BODY,
      });
      page.text(MARGIN_X + 10, y - 52, `Signature Mark: ${sMark.slice(0, 74)}`, {
        font: 'F4',
        size: 8.5,
        rgb: SLATE_DARK,
      });

      y = cardBottom - 8;
    }
  }

  y -= 10;

  // Tamper-Evident Audit Trail Section
  ensureCertSpace(36);
  page.text(MARGIN_X, y, `TAMPER-EVIDENT AUDIT TRAIL (${input.events.length} EVENTS)`, {
    font: 'F2',
    size: 9.5,
    rgb: SLATE_DARK,
  });
  y -= 6;
  page.hLine(MARGIN_X, PAGE_W - MARGIN_X, y, SLATE_DARK, 0.8);
  y -= 14;

  if (input.events.length === 0) {
    page.text(MARGIN_X, y, 'No audit trail events recorded.', {
      font: 'F4',
      size: 8.8,
      rgb: SLATE_MUTED,
    });
    y -= 16;
  } else {
    for (const ev of input.events) {
      const detailLines = ev.detail ? wrapTextLines(ev.detail, 88) : [];
      const rowHeight = 14 + detailLines.length * 10.5 + 8;
      ensureCertSpace(rowHeight);

      const evTime = toPdfAscii(ev.createdAt || '').slice(0, 26);
      const evAction = toPdfAscii(ev.action || 'event').slice(0, 28);
      const evActor = toPdfAscii(ev.actor || 'System').slice(0, 42);

      page.text(MARGIN_X, y, `[${evTime}]`, { font: 'F3', size: 7.4, rgb: SLATE_MUTED });
      page.text(MARGIN_X + 132, y, evAction, { font: 'F2', size: 8, rgb: SLATE_DARK });
      page.text(MARGIN_X + 264, y, evActor, { font: 'F1', size: 8, rgb: SLATE_BODY });
      y -= 11;

      for (const dLine of detailLines) {
        page.text(MARGIN_X + 10, y, dLine, { font: 'F1', size: 7.8, rgb: SLATE_MUTED });
        y -= 10.5;
      }

      page.hLine(MARGIN_X, PAGE_W - MARGIN_X, y + 4, BORDER_SAGE, 0.4);
      y -= 6;
    }
  }

  // Stamp running footers with exact Page X of Y on every page
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i += 1) {
    drawPageFooter(pages[i]!, safeEnvelopeId, safeDocSha, i + 1, totalPages);
  }

  // Serialize to strict %PDF-1.4 with byte-exact xref table
  const totalObjects = 6 + totalPages * 2 + 1;
  const infoObjNum = totalObjects;
  const pageObjNums: number[] = [];
  const objects: Array<{ num: number; content: string }> = [];

  for (let i = 0; i < totalPages; i += 1) {
    pageObjNums.push(7 + i * 2);
  }

  objects.push({ num: 1, content: '<< /Type /Catalog /Pages 2 0 R >>' });
  objects.push({
    num: 2,
    content: `<< /Type /Pages /Kids [ ${pageObjNums.map((n) => `${n} 0 R`).join(' ')} ] /Count ${totalPages} >>`,
  });
  objects.push({ num: 3, content: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' });
  objects.push({ num: 4, content: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>' });
  objects.push({ num: 5, content: '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>' });
  objects.push({
    num: 6,
    content: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>',
  });

  for (let i = 0; i < totalPages; i += 1) {
    const pageNum = 7 + i * 2;
    const contentNum = pageNum + 1;
    const streamText = pages[i]!.build();
    const streamBytesLen = TEXT_ENCODER.encode(streamText).length;

    objects.push({
      num: pageNum,
      content:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> ` +
        `/Contents ${contentNum} 0 R >>`,
    });
    objects.push({
      num: contentNum,
      content: `<< /Length ${streamBytesLen} >>\nstream\n${streamText}endstream`,
    });
  }

  objects.push({
    num: infoObjNum,
    content:
      `<< /Title ${pdfStringLiteral(safeTitle)} ` +
      `/Author ${pdfStringLiteral('Rain Enterprise - Elephant Sign')} ` +
      `/Subject ${pdfStringLiteral(`Envelope ${safeEnvelopeId} - ${safeCounterparty}`)} ` +
      `/Creator ${pdfStringLiteral('Elephant Sign PDF Sealer')} ` +
      `/Producer ${pdfStringLiteral('Elephant Sign')} >>`,
  });

  const parts: Uint8Array[] = [];
  const headerBytes = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
    0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // binary comment
  ]);
  parts.push(headerBytes);
  let cursor = headerBytes.length;

  const offsets = new Map<number, number>();
  for (const obj of objects) {
    offsets.set(obj.num, cursor);
    const encoded = TEXT_ENCODER.encode(`${obj.num} 0 obj\n${obj.content}\nendobj\n`);
    parts.push(encoded);
    cursor += encoded.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (let objNum = 1; objNum <= totalObjects; objNum += 1) {
    const off = offsets.get(objNum) ?? 0;
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  xref +=
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info ${infoObjNum} 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(TEXT_ENCODER.encode(xref));

  return concatBytes(parts);
}

/**
 * Builds a real binary sealed PDF for an Elephant Sign agreement envelope.
 *
 * When `sourcePdfBase64` decodes to a valid `%PDF-` document, appends an incremental
 * Elephant Sign forensic verification banner and SHA-256 stamp directly onto the
 * original PDF bytes (falling back cleanly to the multi-page vector generator when
 * the source PDF is encrypted or uses an unsupported xref/object layout).
 */
export function buildSealedAgreementPdf(input: SealedAgreementPdfInput): Uint8Array {
  if (input.sourcePdfBase64 && input.sourcePdfBase64.trim().length > 0) {
    const sourceBytes = decodeBase64Pdf(input.sourcePdfBase64);
    if (sourceBytes) {
      const stamped = stampPdfIncremental(sourceBytes, {
        envelopeId: input.envelopeId,
        title: input.title,
        counterparty: input.counterparty,
        status: input.status,
        documentSha256: input.documentSha256,
        sealedSha256: input.sealedSha256 ?? null,
      });
      if (stamped) {
        return stamped;
      }
    }
  }

  return generateAgreementAndCertificatePdf(input);
}
