import { describe, expect, it } from 'vitest';
import { parseDocument } from './parse.js';

/**
 * Minimal PDF 1.4 pages, built in the test. Helvetica text only, so extraction does not
 * depend on a font file. The strings below are the exact bytes unpdf 1.9.1 returned;
 * unpdf 2.2.1 has to keep them.
 */
function pdfPages(streams: readonly string[]): Uint8Array {
  const encoder = new TextEncoder();
  const pageCount = streams.length;
  const fontId = 3 + pageCount * 2;
  const kids: string[] = [];
  const objects: string[] = [];
  let id = 3;
  for (const stream of streams) {
    const pageId = id++;
    const contentId = id++;
    kids.push(`${pageId} 0 R`);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${encoder.encode(stream).byteLength} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }
  const body = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [${kids.join(' ')}] >>\nendobj\n`,
    ...objects,
    `${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  ];
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let cursor = encoder.encode(chunks[0] ?? '').byteLength;
  for (const part of body) {
    offsets.push(cursor);
    chunks.push(part);
    cursor += encoder.encode(part).byteLength;
  }
  let xref = `xref\n0 ${fontId + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= fontId; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${fontId + 1} /Root 1 0 R >>\nstartxref\n${cursor}\n%%EOF\n`;
  chunks.push(xref);
  return encoder.encode(chunks.join(''));
}

const PDF = 'application/pdf';

describe('synthetic PDF text', () => {
  it('keeps the extracted text byte-identical', async () => {
    const cases: readonly (readonly [string, Uint8Array, string])[] = [
      [
        'one page',
        pdfPages(['BT /F1 12 Tf 72 720 Td (Northwind keeps the regional proposal) Tj ET']),
        'Northwind keeps the regional proposal',
      ],
      [
        'collapsed spaces',
        pdfPages(['BT /F1 12 Tf 72 720 Td (Hello   world) Tj ET']),
        'Hello world',
      ],
      [
        'two drawing lines',
        pdfPages(['BT /F1 12 Tf 72 720 Td (Line one) Tj T* (Line two) Tj ET']),
        'Line oneLine two',
      ],
      [
        'two pages',
        pdfPages([
          'BT /F1 12 Tf 72 720 Td (Page one) Tj ET',
          'BT /F1 12 Tf 72 720 Td (Page two) Tj ET',
        ]),
        'Page one\nPage two',
      ],
      [
        'blank drawing line',
        pdfPages(['BT /F1 12 Tf 72 720 Td (Top) Tj T* T* (Bottom) Tj ET']),
        'TopBottom',
      ],
    ];
    for (const [label, bytes, expected] of cases) {
      expect(await parseDocument(bytes, PDF), label).toBe(expected);
    }
  });
});
