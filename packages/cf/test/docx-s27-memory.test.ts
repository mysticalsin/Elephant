/**
 * S27-2 and S27-3. Text kept for mammoth is capped. A central-directory count is
 * refused before ZipEntries.load. Images stay inside the inflate caps and out of
 * the archive.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DOCX_RETAINED_TEXT_BYTES, docxZipEntryLoads, parseDocument } from '@vision/cf';
import {
  docxLongProposal,
  docxManyImages,
  inflatedParts,
} from './fixtures/docx-realistic-fixtures.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHRASE = 'Northwind keeps the regional proposal';
const TEXT_CAP = 4 * 1024 * 1024;
const ENTRY_LIMIT = 256;

const OPEN = new TextEncoder().encode(
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>',
);
const CLOSE = new TextEncoder().encode('</w:t></w:r></w:p></w:body></w:document>');

function textDocument(size: number): Uint8Array {
  const plain = new Uint8Array(size);
  plain.set(OPEN, 0);
  plain.set(new TextEncoder().encode(PHRASE), OPEN.length);
  plain.fill(0x41, OPEN.length + PHRASE.length, plain.length - CLOSE.length);
  plain.set(CLOSE, plain.length - CLOSE.length);
  return plain;
}

async function docxWithText(size: number): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', textDocument(size));
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

async function docxClaiming(count: number): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
  );
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip has no central directory');
  view.setUint16(eocd + 8, count, true);
  view.setUint16(eocd + 10, count, true);
  return bytes;
}

async function docxWithImage(size: number): Promise<Uint8Array> {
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

describe('docx memory bounds', () => {
  it('rejects a text part one byte past 4 MiB', async () => {
    const bytes = await docxWithText(TEXT_CAP + 1);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 60_000);

  it('rejects a text part one byte past the retained cap', async () => {
    const bytes = await docxWithText(DOCX_RETAINED_TEXT_BYTES + 1);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
  }, 60_000);

  it('refuses a claimed entry count before ZipEntries.load', async () => {
    const before = docxZipEntryLoads();
    const bytes = await docxClaiming(4096);
    await expect(parseDocument(bytes, DOCX)).rejects.toThrow('That file is too large');
    expect(docxZipEntryLoads()).toBe(before);
  });

  it('accepts a claimed count at the limit and refuses one past it', async () => {
    const atLimit = await docxClaiming(ENTRY_LIMIT);
    const before = docxZipEntryLoads();
    expect(await parseDocument(atLimit, DOCX)).toContain(PHRASE);
    expect(docxZipEntryLoads()).toBe(before + 1);

    const past = await docxClaiming(ENTRY_LIMIT + 1);
    const afterAccept = docxZipEntryLoads();
    await expect(parseDocument(past, DOCX)).rejects.toThrow('That file is too large');
    expect(docxZipEntryLoads()).toBe(afterAccept);
  });

  it('counts an image that is larger than the text cap and leaves it out of the text', async () => {
    const bytes = await docxWithImage(8 * 1024 * 1024);
    expect(await parseDocument(bytes, DOCX)).toBe(PHRASE);
  }, 60_000);

  it('accepts a long text proposal and a file of many images', async () => {
    const proposal = await docxLongProposal();
    const proposalParts = await inflatedParts(proposal);
    expect(proposal.byteLength).toBeLessThan(1024 * 1024);
    expect(proposalParts.largest).toBeLessThan(TEXT_CAP);
    expect(proposalParts.total).toBeLessThan(TEXT_CAP);
    expect(await parseDocument(proposal, DOCX)).toContain('Section 120');

    const images = await docxManyImages();
    const imageParts = await inflatedParts(images);
    expect(images.byteLength).toBeLessThan(25 * 1024 * 1024);
    expect(images.byteLength).toBeGreaterThan(20 * 1024 * 1024);
    expect(imageParts.total).toBeGreaterThan(TEXT_CAP);
    expect(imageParts.largest).toBeLessThan(32 * 1024 * 1024);
    expect(await parseDocument(images, DOCX)).toContain(PHRASE);
  }, 60_000);
});
