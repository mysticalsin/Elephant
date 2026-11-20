/**
 * Heap at the text cap, measured the way the isolate sees it: heapUsed + external.
 * A forced GC runs before the baseline when node was started with --expose-gc.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DOCX_RETAINED_TEXT_BYTES, parseDocument } from '../packages/cf/src/knowledge/parse.ts';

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
