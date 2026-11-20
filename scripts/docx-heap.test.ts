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

const DOC_XML = Buffer.from(
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
);

function storedPart(name: string, data: Buffer): Buffer {
  const nameBytes = Buffer.from(name);
  const out = Buffer.alloc(30 + nameBytes.length + data.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint32(18, data.length, true);
  view.setUint32(22, data.length, true);
  view.setUint16(26, nameBytes.length, true);
  out.set(nameBytes, 30);
  out.set(data, 30 + nameBytes.length);
  return out;
}

function centralPart(
  name: string,
  method: number,
  compressed: number,
  uncompressed: number,
  offset: number,
): Buffer {
  const nameBytes = Buffer.from(name);
  const out = Buffer.alloc(46 + nameBytes.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(10, method, true);
  view.setUint32(20, compressed, true);
  view.setUint32(24, uncompressed, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint32(42, offset, true);
  out.set(nameBytes, 46);
  return out;
}

/**
 * One deflated non-text part just under the 25 MiB upload. The declared size is
 * the real inflate size, which is under the 32 MiB part cap, so the text-part
 * check does not refuse it. Level 0 keeps the compressed size on that cap.
 */
function deflatedMediaUpload(): { bytes: Uint8Array; mediaMethod: number } {
  const rawSize = MAX_KNOWLEDGE_BYTES - 16 * 1024;
  const raw = Buffer.allocUnsafe(rawSize);
  const key = Buffer.alloc(32, 1);
  const iv = Buffer.alloc(16, 7);
  const cipher = createCipheriv('aes-256-ctr', key, iv);
  const stream = cipher.update(Buffer.alloc(rawSize));
  cipher.final();
  raw.set(stream);
  const compressed = deflateRawSync(raw, { level: 0 });
  const name = Buffer.from('word/media/blob.bin');
  const media = Buffer.alloc(30 + name.length + compressed.length);
  const view = new DataView(media.buffer, media.byteOffset, media.byteLength);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(8, 8, true);
  view.setUint32(18, compressed.length, true);
  view.setUint32(22, raw.length, true);
  view.setUint16(26, name.length, true);
  media.set(name, 30);
  media.set(compressed, 30 + name.length);
  const doc = storedPart('word/document.xml', DOC_XML);
  const locals = Buffer.concat([doc, media]);
  const cd = Buffer.concat([
    centralPart('word/document.xml', 0, DOC_XML.length, DOC_XML.length, 0),
    centralPart('word/media/blob.bin', 8, compressed.length, raw.length, doc.length),
  ]);
  const eocd = Buffer.alloc(22);
  const end = new DataView(eocd.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 2, true);
  end.setUint16(10, 2, true);
  end.setUint32(12, cd.length, true);
  end.setUint32(16, locals.length, true);
  const bytes = new Uint8Array(locals.length + cd.length + eocd.length);
  bytes.set(locals, 0);
  bytes.set(cd, locals.length);
  bytes.set(eocd, locals.length + cd.length);
  if (bytes.byteLength > MAX_KNOWLEDGE_BYTES) {
    throw new Error(`deflated upload is ${bytes.byteLength}, over 25 MiB`);
  }
  return { bytes, mediaMethod: media[8] ?? 0 };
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
    const text = await parseDocument(bytes, DOCX);
    if (!text.includes(PHRASE)) throw new Error('inflate path did not return the document text');
    return Math.max(peak, heapBytes());
  } finally {
    clearInterval(timer);
  }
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

  it('inflates one deflated non-text part at the 25 MiB upload', async () => {
    const upload = deflatedMediaUpload();
    const bytes = upload.bytes;
    expect(bytes.byteLength).toBeGreaterThan(24 * 1024 * 1024);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_KNOWLEDGE_BYTES);
    expect(upload.mediaMethod).toBe(8);
    const peaks: number[] = [];
    for (let i = 0; i < RUNS; i++) peaks.push(await peakDuring(bytes));
    peaks.sort((a, b) => a - b);
    const min = peaks[0] ?? 0;
    const max = peaks[peaks.length - 1] ?? 0;
    const median = peaks[Math.floor(peaks.length / 2)] ?? 0;
    const headroom = HEAP_BOUND - max;
    console.log(
      `docx 25MiB heap n=${RUNS} min=${min} median=${median} max=${max} headroom=${headroom}`,
    );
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
