import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@vision/cf';
import {
  docxFixture,
  mdFixture,
  pdfFixture,
  pptxFixture,
  txtFixture,
  xlsxFixture,
} from './fixtures.js';

const PHRASE = 'Northwind keeps the regional proposal';

describe('parseDocument', () => {
  it('is the reusable parser for every supported file', async () => {
    const files = [
      [txtFixture(), 'text/plain'],
      [mdFixture(), 'text/markdown'],
      [pdfFixture(), 'application/pdf'],
      [docxFixture(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      [xlsxFixture(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      [pptxFixture(), 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ] as const;
    for (const [bytes, mediaType] of files) {
      expect(await parseDocument(bytes, mediaType)).toContain(PHRASE);
    }
  });

  it('rejects a spreadsheet whose local header hides a large inflate', async () => {
    const row = '<row><c t="inlineStr"><is><t>Harbour</t></is></c></row>';
    const xml = `<?xml version="1.0"?><worksheet><sheetData>${row.repeat(200_000)}</sheetData></worksheet>`;
    const zip = new JSZip();
    zip.file('xl/worksheets/sheet1.xml', xml);
    const raw = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const lied = new Uint8Array(raw);
    const view = new DataView(lied.buffer, lied.byteOffset, lied.byteLength);
    let offset = 0;
    while (offset + 30 <= lied.byteLength) {
      if (view.getUint32(offset, true) !== 0x04034b50) break;
      view.setUint32(offset + 22, 100, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const compressed = view.getUint32(offset + 18, true);
      offset += 30 + nameLen + extraLen + compressed;
    }
    await expect(
      parseDocument(lied, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    ).rejects.toThrow(/too large|could not be read/);
  });

  it('rejects a zip once the inflated bytes pass the output cap', async () => {
    const zip = new JSZip();
    zip.file('xl/media/pad.bin', new Uint8Array(9 * 1024 * 1024));
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<?xml version="1.0"?><worksheet><sheetData><row><c t="inlineStr"><is><t>Hi</t></is></c></row></sheetData></worksheet>',
    );
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    await expect(
      parseDocument(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    ).rejects.toThrow(/too large/);
  });

  it('finishes a pathological sheet within two seconds', async () => {
    const xml = `<?xml version="1.0"?><worksheet>${'<row>'.repeat(100_000)}</worksheet>`;
    const zip = new JSZip();
    zip.file('xl/worksheets/sheet1.xml', xml);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const started = Date.now();
    await parseDocument(
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ).catch(() => undefined);
    expect(Date.now() - started).toBeLessThan(2_000);
  }, 2_500);
});
