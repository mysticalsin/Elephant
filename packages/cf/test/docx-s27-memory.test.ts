/**
 * S27-2 and S27-3. A text part past the bytes we keep for mammoth is refused,
 * and a central directory that claims thousands of records is refused before
 * those records are built.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { docxLivePeakBytes, lastDocxMeasuredPeak, parseDocument } from '@vision/cf';
import {
  docxLongProposal,
  docxManyImages,
  inflatedParts,
} from './fixtures/docx-realistic-fixtures.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const RETAINED = 16 * 1024 * 1024;

function findEocd(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = bytes.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) return i;
  }
  throw new Error('zip has no central directory');
}

describe('docx memory bounds', () => {
  it('rejects a text part one byte past the bytes kept for mammoth', async () => {
    const plain = new Uint8Array(RETAINED + 1);
    const open = new TextEncoder().encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>',
    );
    const close = new TextEncoder().encode('</w:t></w:r></w:p></w:body></w:document>');
    plain.set(open, 0);
    plain.fill(0x41, open.length, plain.length - close.length);
    plain.set(close, plain.length - close.length);
    const zip = new JSZip();
    zip.file('word/document.xml', plain);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 60_000);

  it('rejects a central directory that claims thousands of records', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
    );
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findEocd(bytes);
    view.setUint16(eocd + 8, 4096, true);
    view.setUint16(eocd + 10, 4096, true);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  });

  it('keeps the live-byte total under 64 MiB, and under 128 MiB', () => {
    const peak = docxLivePeakBytes();
    expect(peak).toBe(25 * 1024 * 1024 + 16 * 1024 * 1024 + 16 * 1024 * 1024 + 64 * 1024);
    expect(peak).toBeLessThan(64 * 1024 * 1024);
    expect(peak).toBeLessThan(128 * 1024 * 1024);
  });

  it('accepts a long text proposal and a file of many images', async () => {
    const proposal = await docxLongProposal();
    const proposalParts = await inflatedParts(proposal);
    expect(proposal.byteLength).toBeLessThan(1024 * 1024);
    expect(proposalParts.largest).toBeLessThan(16 * 1024 * 1024);
    expect(proposalParts.total).toBeLessThan(16 * 1024 * 1024);
    expect(await parseDocument(proposal, DOCX)).toContain('Section 120');

    const images = await docxManyImages();
    const imageParts = await inflatedParts(images);
    expect(images.byteLength).toBeLessThan(25 * 1024 * 1024);
    expect(images.byteLength).toBeGreaterThan(20 * 1024 * 1024);
    expect(imageParts.total).toBeGreaterThan(16 * 1024 * 1024);
    expect(imageParts.largest).toBeLessThan(32 * 1024 * 1024);
    expect(await parseDocument(images, DOCX)).toContain(PHRASE);
    expect(lastDocxMeasuredPeak()).toBeLessThan(64 * 1024 * 1024);
  }, 60_000);

  it('accepts a text part at the retained cap and stays under 64 MiB live', async () => {
    const plain = new Uint8Array(RETAINED);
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
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    expect(await parseDocument(bytes, DOCX)).toContain(PHRASE);
    expect(lastDocxMeasuredPeak()).toBeLessThan(64 * 1024 * 1024);
    expect(lastDocxMeasuredPeak()).toBeLessThan(docxLivePeakBytes());
  }, 60_000);
});
