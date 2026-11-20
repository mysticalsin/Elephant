/**
 * S27-2 and S27-3. A text part past the bytes we keep for mammoth is refused,
 * and a central directory that claims thousands of records is refused before
 * those records are built.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@vision/cf';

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
});
