/**
 * Heap at the text cap, measured the way the isolate sees it: heapUsed + external.
 * A forced GC runs before the baseline when node was started with --expose-gc.
 */
import { createCipheriv } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  DOCX_RETAINED_TEXT_BYTES,
  MAX_KNOWLEDGE_BYTES,
  parseDocument,
} from '../packages/cf/src/knowledge/parse.ts';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const HEAP_BOUND = 100_663_296;
const RUNS = 50;

function heapBytes(): number {
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.external;
}

function collect(): void {
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
}

async function textAtCap(): Promise<Uint8Array> {
  const plain = new Uint8Array(DOCX_RETAINED_TEXT_BYTES);
  const open = new TextEncoder().encode(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>',
  );
  const close = new TextEncoder().encode('</w:t></w:r></w:p></w:body></w:document>');
  plain.set(open, 0);
  plain.set(new TextEncoder().encode(PHRASE), open.length);
  plain.fill(0x41, open.length + PHRASE.length, plain.length - close.length);
  plain.set(close, plain.length - close.length);
  const zip = new JSZip();
  zip.file('word/document.xml', plain);
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

async function withImage(size: number): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
  );
  const raw = new Uint8Array(size);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 17) & 0xff;
  zip.file('word/media/big.jpeg', raw);
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

async function small(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

async function peakWhileParsing(bytes: Uint8Array): Promise<number> {
  collect();
  let peak = heapBytes();
  const timer = setInterval(() => {
    peak = Math.max(peak, heapBytes());
  }, 1);
  try {
    const text = await parseDocument(bytes, DOCX);
    peak = Math.max(peak, heapBytes());
    if (!text.includes(PHRASE)) throw new Error('document text missing');
    return peak;
  } finally {
    clearInterval(timer);
  }
}

const OPEN = Buffer.from(
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE} `,
);
const CLOSE = Buffer.from('</w:t></w:r></w:p></w:body></w:document>');

function zip64Signature(bytes: Uint8Array): boolean {
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0x50 || bytes[i + 1] !== 0x4b || bytes[i + 2] !== 0x06) continue;
    if (bytes[i + 3] === 0x06 || bytes[i + 3] === 0x07) return true;
  }
  return false;
}

/** One deflated part, just under the 25 MiB upload. Level 0 keeps the size on the cap. */
function deflatedUpload(): Uint8Array {
  const rawSize = MAX_KNOWLEDGE_BYTES - 8192;
  for (let seed = 1; seed <= 8; seed++) {
    const raw = Buffer.allocUnsafe(rawSize);
    const key = Buffer.alloc(32, seed);
    const iv = Buffer.alloc(16, 7);
    const cipher = createCipheriv('aes-256-ctr', key, iv);
    const stream = cipher.update(Buffer.alloc(rawSize - OPEN.length - CLOSE.length));
    cipher.final();
    raw.set(OPEN, 0);
    raw.set(stream, OPEN.length);
    raw.set(CLOSE, raw.length - CLOSE.length);
    const compressed = deflateRawSync(raw, { level: 0 });
    const name = Buffer.from('word/document.xml');
    const local = Buffer.alloc(30 + name.length + compressed.length);
    const view = new DataView(local.buffer, local.byteOffset, local.byteLength);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, 8, true);
    view.setUint32(18, compressed.length, true);
    view.setUint32(22, raw.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(compressed, 30 + name.length);
    const central = Buffer.alloc(46 + name.length);
    const cd = new DataView(central.buffer, central.byteOffset, central.byteLength);
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(10, 8, true);
    cd.setUint32(20, compressed.length, true);
    cd.setUint32(24, raw.length, true);
    cd.setUint16(28, name.length, true);
    central.set(name, 46);
    const eocd = Buffer.alloc(22);
    const end = new DataView(eocd.buffer);
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, 1, true);
    end.setUint16(10, 1, true);
    end.setUint32(12, central.length, true);
    end.setUint32(16, local.length, true);
    const bytes = new Uint8Array(local.length + central.length + eocd.length);
    bytes.set(local, 0);
    bytes.set(central, local.length);
    bytes.set(eocd, local.length + central.length);
    if (bytes.byteLength <= MAX_KNOWLEDGE_BYTES && !zip64Signature(bytes)) return bytes;
  }
  throw new Error('deflated upload did not fit under 25 MiB');
}

async function peakDuring(bytes: Uint8Array): Promise<number> {
  collect();
  await new Promise((resolve) => setImmediate(resolve));
  collect();
  let peak = heapBytes();
  const timer = setInterval(() => {
    peak = Math.max(peak, heapBytes());
  }, 1);
  try {
    await parseDocument(bytes, DOCX);
  } catch {
    // The text cap refuses this part. The samples above are the measurement.
  } finally {
    clearInterval(timer);
  }
  return Math.max(peak, heapBytes());
}

describe('docx heap', () => {
  it('stays under 96 MiB while parsing a document at the text cap', async () => {
    const bytes = await textAtCap();
    const peaks: number[] = [];
    for (let i = 0; i < RUNS; i++) peaks.push(await peakWhileParsing(bytes));
    peaks.sort((a, b) => a - b);
    const min = peaks[0] ?? 0;
    const max = peaks[peaks.length - 1] ?? 0;
    const median = peaks[Math.floor(peaks.length / 2)] ?? 0;
    console.log(`docx heap n=${RUNS} min=${min} median=${median} max=${max}`);
    expect(max).toBeLessThanOrEqual(HEAP_BOUND);
    expect(max).toBeLessThan(128 * 1024 * 1024);
  }, 180_000);

  it('stays under 96 MiB for one deflated part at the 25 MiB upload', async () => {
    const bytes = deflatedUpload();
    expect(bytes.byteLength).toBeGreaterThan(24 * 1024 * 1024);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_KNOWLEDGE_BYTES);
    expect(bytes[8]).toBe(8);
    const peaks: number[] = [];
    for (let i = 0; i < RUNS; i++) peaks.push(await peakDuring(bytes));
    peaks.sort((a, b) => a - b);
    const min = peaks[0] ?? 0;
    const max = peaks[peaks.length - 1] ?? 0;
    const median = peaks[Math.floor(peaks.length / 2)] ?? 0;
    console.log(`docx 25MiB heap n=${RUNS} min=${min} median=${median} max=${max}`);
    expect(max).toBeLessThanOrEqual(HEAP_BOUND);
  }, 180_000);

  it('does not keep an image in the archive the text reader holds', async () => {
    const plain = await small();
    const image = await withImage(8 * 1024 * 1024);
    collect();
    await parseDocument(plain, DOCX);
    collect();
    const afterPlain = heapBytes();
    await parseDocument(image, DOCX);
    const afterImage = heapBytes();
    expect(afterImage - afterPlain).toBeLessThan(4 * 1024 * 1024);
  }, 60_000);
});
