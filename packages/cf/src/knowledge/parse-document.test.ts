import { deflateRawSync } from 'node:zlib';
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

  const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const sheet =
    '<?xml version="1.0"?><worksheet><sheetData><row><c t="inlineStr"><is><t>Hi</t></is></c></row></sheetData></worksheet>';

  function concat(parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  /** One local header. `declared` is the size the header claims, which can disagree with `payload`. */
  function localEntry(
    name: string,
    method: number,
    payload: Uint8Array,
    declared: number,
    flags = 0,
  ): Uint8Array {
    const nameBytes = new TextEncoder().encode(name);
    const out = new Uint8Array(30 + nameBytes.length + payload.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(6, flags, true);
    view.setUint16(8, method, true);
    view.setUint32(18, payload.length, true);
    view.setUint32(22, declared, true);
    out.set(nameBytes, 30);
    view.setUint16(26, nameBytes.length, true);
    out.set(payload, 30 + nameBytes.length);
    return out;
  }

  function sheetEntry(): Uint8Array {
    const payload = new TextEncoder().encode(sheet);
    return localEntry('xl/worksheets/sheet1.xml', 0, payload, payload.length);
  }

  it('rejects a zip past the entry cap', async () => {
    // The last header carries a data descriptor. The entry-count check is the one that reports
    // the size error; without it this file is refused as unreadable instead.
    const bytes = concat([
      ...Array.from({ length: 64 }, (_, index) =>
        localEntry(`pad-${index}`, 0, Uint8Array.of(index & 0xff), 1),
      ),
      localEntry('xl/worksheets/sheet1.xml', 0, Uint8Array.of(0), 1, 0x08),
    ]);
    await expect(parseDocument(bytes, xlsx)).rejects.toThrow(/too large/);
  });

  it('rejects a zip past the declared ratio cap', async () => {
    const compressed = deflateRawSync(new TextEncoder().encode(sheet));
    const declared = compressed.length * 101;
    expect(declared).toBeLessThan(8 * 1024 * 1024);
    expect(declared / compressed.length).toBeGreaterThan(100);
    await expect(
      parseDocument(localEntry('xl/worksheets/sheet1.xml', 8, compressed, declared), xlsx),
    ).rejects.toThrow(/too large/);
  });

  it('rejects a zip past the declared size cap', async () => {
    const tail = '</sheetData></worksheet>';
    const head =
      '<?xml version="1.0"?><worksheet><sheetData><row><c t="inlineStr"><is><t>Hi</t></is></c></row>';
    const payload = new TextEncoder().encode(head + tail);
    const stored = new Uint8Array(100_000);
    stored.set(payload);
    const declared = 8 * 1024 * 1024 + 1;
    expect(declared / stored.byteLength).toBeLessThanOrEqual(100);
    expect(stored.byteLength).toBeLessThan(8 * 1024 * 1024);
    await expect(
      parseDocument(localEntry('xl/worksheets/sheet1.xml', 0, stored, declared), xlsx),
    ).rejects.toThrow(/too large/);
  });

  it('rejects a payload past the byte cap when the header size stays small', async () => {
    const payload = new Uint8Array(8 * 1024 * 1024 + 1);
    const stored = concat([localEntry('xl/media/pad.bin', 0, payload, 100), sheetEntry()]);
    // An unknown method still has to report the size error. The method is only considered
    // after the compressed length is under the cap.
    const unknown = localEntry('xl/media/pad.bin', 99, payload, 100);
    await expect(parseDocument(stored, xlsx)).rejects.toThrow(/too large/);
    await expect(parseDocument(unknown, xlsx)).rejects.toThrow(/too large/);
  });

  it('rejects a deflate past the output cap when the header ratio stays under the limit', async () => {
    const bomb = new Uint8Array(9 * 1024 * 1024);
    const compressed = deflateRawSync(bomb);
    const declared = compressed.length * 20;
    expect(declared).toBeLessThan(8 * 1024 * 1024);
    expect(declared / compressed.length).toBeLessThanOrEqual(100);
    expect(compressed.length).toBeLessThan(8 * 1024 * 1024);
    await expect(
      parseDocument(localEntry('xl/media/pad.bin', 8, compressed, declared), xlsx),
    ).rejects.toThrow(/too large/);
  });

  it('stops inflating once the output passes the cap', async () => {
    const outputCap = 8 * 1024 * 1024;
    // One decompressor chunk past the cap. The rest of a 9 MiB bomb must not be read.
    const inflateStop = outputCap + 4096;
    const bomb = new Uint8Array(9 * 1024 * 1024);
    const compressed = deflateRawSync(bomb);
    const declared = compressed.length * 20;
    const scope = globalThis as typeof globalThis & {
      DecompressionStream: new (format: string) => {
        writable: WritableStream<Uint8Array>;
        readable: ReadableStream<Uint8Array>;
      };
    };
    const real = scope.DecompressionStream;
    let inflated = 0;
    function Counting(this: unknown, format: string) {
      if (new.target === undefined) throw new TypeError('DecompressionStream');
      const stream = new real(format);
      const source = stream.readable.getReader();
      const readable = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await source.read();
          if (next.done) {
            controller.close();
            return;
          }
          inflated += next.value.byteLength;
          controller.enqueue(next.value);
        },
        cancel(reason) {
          return source.cancel(reason);
        },
      });
      return { writable: stream.writable, readable };
    }
    scope.DecompressionStream = Counting as unknown as typeof real;
    try {
      await expect(
        parseDocument(localEntry('xl/media/pad.bin', 8, compressed, declared), xlsx),
      ).rejects.toThrow(/too large/);
    } finally {
      scope.DecompressionStream = real;
    }
    expect(inflated).toBeGreaterThan(outputCap);
    expect(inflated).toBeLessThanOrEqual(inflateStop);
  });

  it('rejects a deflated spreadsheet whose header ratio is past the limit', async () => {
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

  function crc32(data: Uint8Array): number {
    let crc = ~0;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return ~crc >>> 0;
  }

  function storedLocal(name: string, data: Uint8Array): Uint8Array {
    const nameBytes = new TextEncoder().encode(name);
    const out = new Uint8Array(30 + nameBytes.length + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint32(14, crc32(data), true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, nameBytes.length, true);
    out.set(nameBytes, 30);
    out.set(data, 30 + nameBytes.length);
    return out;
  }

  function centralEntry(name: string, data: Uint8Array, offset: number): Uint8Array {
    const nameBytes = new TextEncoder().encode(name);
    const out = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint32(16, crc32(data), true);
    view.setUint32(20, data.length, true);
    view.setUint32(24, data.length, true);
    view.setUint16(28, nameBytes.length, true);
    view.setUint32(42, offset, true);
    out.set(nameBytes, 46);
    return out;
  }

  /** A small stored docx, then a central directory that points past it at a second copy. */
  function docxWithCentralDirectoryPastTheCap(safeText: string, hiddenText: string): Uint8Array {
    const part = (text: string): [string, Uint8Array][] => {
      const enc = (value: string) => new TextEncoder().encode(value);
      return [
        [
          '[Content_Types].xml',
          enc(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
          ),
        ],
        [
          '_rels/.rels',
          enc(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
          ),
        ],
        [
          'word/document.xml',
          enc(
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
          ),
        ],
      ];
    };
    const safe = concat(part(safeText).map(([name, data]) => storedLocal(name, data)));
    const hidden = part(hiddenText);
    const hiddenLocals = hidden.map(([name, data]) => storedLocal(name, data));
    const cdSize = hidden.reduce(
      (sum, [name]) => sum + 46 + new TextEncoder().encode(name).length,
      0,
    );
    let cursor = safe.length + cdSize + 22;
    const directory = concat(
      hidden.map(([name, data]) => {
        const entry = centralEntry(name, data, cursor);
        cursor += storedLocal(name, data).length;
        return entry;
      }),
    );
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, hidden.length, true);
    view.setUint16(10, hidden.length, true);
    view.setUint32(12, directory.length, true);
    view.setUint32(16, safe.length, true);
    return concat([safe, directory, end, concat(hiddenLocals)]);
  }

  it('refuses a docx whose central directory points outside the capped local entries', async () => {
    const bytes = docxWithCentralDirectoryPastTheCap('capped reader', 'outside the cap');
    await expect(
      parseDocument(
        bytes,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).rejects.toThrow('That file could not be read');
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
