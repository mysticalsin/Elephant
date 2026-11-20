import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth/mammoth.browser.js';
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

  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  async function expectUnread(bytes: Uint8Array): Promise<void> {
    const extract = mammoth.extractRawText;
    let calls = 0;
    mammoth.extractRawText = async (input) => {
      calls += 1;
      return extract.call(mammoth, input);
    };
    try {
      await parseDocument(bytes, DOCX);
      throw new Error('parser accepted the file');
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      expect(message).toBe('That file could not be read');
      expect(calls).toBe(0);
    } finally {
      mammoth.extractRawText = extract;
    }
  }

  it('refuses a docx whose central directory points outside the capped local entries', async () => {
    await expectUnread(docxWithCentralDirectoryPastTheCap('capped reader', 'outside the cap'));
  });

  function u16(value: number): Uint8Array {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, value, true);
    return out;
  }

  function u32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    return out;
  }

  function u64(value: number): Uint8Array {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    return out;
  }

  function wordDocument(text: string): Uint8Array {
    return new TextEncoder().encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    );
  }

  function wordPackage(
    text: string,
    extra: { name: string; data: Uint8Array }[] = [],
  ): {
    name: string;
    data: Uint8Array;
  }[] {
    return [
      {
        name: '[Content_Types].xml',
        data: new TextEncoder().encode(
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        ),
      },
      {
        name: '_rels/.rels',
        data: new TextEncoder().encode(
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        ),
      },
      { name: 'word/document.xml', data: wordDocument(text) },
      ...extra,
    ];
  }

  interface LocalPart {
    name: string;
    data: Uint8Array;
    method?: number;
    flags?: number;
  }

  interface CentralPart extends LocalPart {
    offset: number;
    compressed?: number;
    uncompressed?: number;
  }

  function partLocal(part: LocalPart): Uint8Array {
    const nameBytes = new TextEncoder().encode(part.name);
    const out = new Uint8Array(30 + nameBytes.length + part.data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, part.flags ?? 0, true);
    view.setUint16(8, part.method ?? 0, true);
    view.setUint32(14, crc32(part.data), true);
    view.setUint32(18, part.data.length, true);
    view.setUint32(22, part.data.length, true);
    view.setUint16(26, nameBytes.length, true);
    out.set(nameBytes, 30);
    out.set(part.data, 30 + nameBytes.length);
    return out;
  }

  function centralRecord(part: CentralPart): Uint8Array {
    const nameBytes = new TextEncoder().encode(part.name);
    const compressed = part.compressed ?? part.data.length;
    const uncompressed = part.uncompressed ?? part.data.length;
    const out = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, part.flags ?? 0, true);
    view.setUint16(10, part.method ?? 0, true);
    view.setUint32(16, crc32(part.data), true);
    view.setUint32(20, compressed, true);
    view.setUint32(24, uncompressed, true);
    view.setUint16(28, nameBytes.length, true);
    view.setUint32(42, part.offset >>> 0, true);
    out.set(nameBytes, 46);
    return out;
  }

  function zipPackage(
    locals: LocalPart[],
    records: Uint8Array[],
    options: {
      gap?: number;
      disk?: number;
      startDisk?: number;
      count?: number;
      total?: number;
      cdOffset?: number;
      cdSize?: number;
      trailing?: Uint8Array;
      between?: Uint8Array;
    } = {},
  ): Uint8Array {
    const localBlob = concat(locals.map((part) => partLocal(part)));
    const gap = new Uint8Array(options.gap ?? 0);
    const directory = concat(records);
    const between = options.between ?? new Uint8Array();
    const trailing = options.trailing ?? new Uint8Array();
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(4, options.disk ?? 0, true);
    view.setUint16(6, options.startDisk ?? 0, true);
    view.setUint16(8, options.count ?? records.length, true);
    view.setUint16(10, options.total ?? records.length, true);
    view.setUint32(12, options.cdSize ?? directory.length, true);
    view.setUint32(16, (options.cdOffset ?? localBlob.length + gap.length) >>> 0, true);
    return concat([localBlob, gap, directory, between, end, trailing]);
  }

  function placed(parts: LocalPart[]): { locals: LocalPart[]; rows: CentralPart[] } {
    let offset = 0;
    const rows: CentralPart[] = [];
    for (const part of parts) {
      rows.push({ ...part, offset });
      offset += partLocal(part).length;
    }
    return { locals: parts, rows };
  }

  it('reads a word file whose directory sits on the end of the capped walk', async () => {
    const { locals, rows } = placed(wordPackage('exact cap'));
    const text = await parseDocument(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row)),
      ),
      DOCX,
    );
    expect(text).toBe('exact cap');
  });

  it('refuses a directory one byte past the capped walk', async () => {
    const { locals, rows } = placed(wordPackage('one past'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row)),
        { gap: 1 },
      ),
    );
  });

  it('refuses a directory that does not start where the capped walk stopped', async () => {
    const { locals, rows } = placed(wordPackage('shifted directory'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row)),
        { gap: 8 },
      ),
    );
  });

  it('refuses a central directory hidden in a skipped local payload', async () => {
    const hidden = partLocal({
      name: 'word/document.xml',
      data: wordDocument('hidden past the walk'),
    });
    const padName = new TextEncoder().encode('pad.bin');
    const { locals } = placed([{ name: 'pad.bin', data: hidden }]);
    await expectUnread(
      zipPackage(locals, [
        centralRecord({
          name: 'word/document.xml',
          data: wordDocument('hidden past the walk'),
          offset: 30 + padName.length,
        }),
      ]),
    );
  });

  it('refuses a directory count that is not the walked entry count', async () => {
    const data = wordDocument('total');
    const { locals } = placed([{ name: 'word/document.xml', data }]);
    const record = centralRecord({ name: 'word/document.xml', data, offset: 0 });
    await expectUnread(zipPackage(locals, [record, record], { count: 2, total: 2 }));
  });

  it('refuses a directory offset of 0xffffffff because it is not the walk end', async () => {
    const data = wordDocument('zip64');
    const name = new TextEncoder().encode('word/document.xml');
    const local = partLocal({ name: 'word/document.xml', data });
    const extra = concat([u16(1), u16(8), u64(0)]);
    const record = new Uint8Array(46 + name.length + extra.length);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 45, true);
    view.setUint16(6, 45, true);
    view.setUint32(16, crc32(data), true);
    view.setUint32(20, data.length, true);
    view.setUint32(24, data.length, true);
    view.setUint16(28, name.length, true);
    view.setUint16(30, extra.length, true);
    view.setUint32(42, 0xffffffff, true);
    record.set(name, 46);
    record.set(extra, 46 + name.length);
    const zip64 = concat([
      u32(0x06064b50),
      u64(44),
      u16(45),
      u16(45),
      u32(0),
      u32(0),
      u64(1),
      u64(1),
      u64(record.length),
      u64(local.length),
    ]);
    const locator = concat([u32(0x07064b50), u32(0), u64(local.length + record.length), u32(1)]);
    await expectUnread(
      zipPackage([{ name: 'word/document.xml', data }], [record], {
        count: 1,
        total: 1,
        cdOffset: 0xffffffff,
        between: concat([zip64, locator]),
      }),
    );
  });

  it('refuses a central-directory name that is not the local name', async () => {
    const { locals, rows } = placed(wordPackage('cd name'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) =>
          centralRecord(
            row.name === 'word/document.xml' ? { ...row, name: 'word/other.xml' } : row,
          ),
        ),
      ),
    );
  });

  it('refuses a compression method that is not the local method', async () => {
    const { locals, rows } = placed(
      wordPackage('method', [{ name: 'pad.bin', data: Uint8Array.of(1, 2, 3, 4) }]),
    );
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row.name === 'pad.bin' ? { ...row, method: 8 } : row)),
      ),
    );
  });

  it('refuses general-purpose flags that are not the local flags', async () => {
    const { locals, rows } = placed(wordPackage('flags'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) =>
          centralRecord(row.name === 'word/document.xml' ? { ...row, flags: 0x800 } : row),
        ),
      ),
    );
  });

  it('refuses a compressed size that is not the local size', async () => {
    const { locals, rows } = placed(
      wordPackage('compressed', [{ name: 'pad.bin', data: Uint8Array.of(1, 2, 3, 4) }]),
    );
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row.name === 'pad.bin' ? { ...row, compressed: 3 } : row)),
      ),
    );
  });

  it('refuses an uncompressed size that is not the local size', async () => {
    const { locals, rows } = placed(
      wordPackage('uncompressed', [{ name: 'pad.bin', data: Uint8Array.of(1, 2, 3, 4) }]),
    );
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) =>
          centralRecord(row.name === 'pad.bin' ? { ...row, uncompressed: 3 } : row),
        ),
      ),
    );
  });

  it('refuses a zip split across disks', async () => {
    const { locals, rows } = placed(wordPackage('disk'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row)),
        { disk: 1, startDisk: 1 },
      ),
    );
  });

  it('refuses a directory that names the same local entry twice', async () => {
    const data = wordDocument('seen');
    const locals = [
      { name: 'word/document.xml', data },
      { name: 'pad.bin', data: Uint8Array.of(9) },
    ];
    const record = centralRecord({ name: 'word/document.xml', data, offset: 0 });
    await expectUnread(zipPackage(locals, [record, record]));
  });

  function endRecord(
    count: number,
    cdSize: number,
    cdOffset: number,
    comment: Uint8Array<ArrayBufferLike> = new Uint8Array(),
  ): Uint8Array {
    const out = new Uint8Array(22 + comment.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, count, true);
    view.setUint16(10, count, true);
    view.setUint32(12, cdSize, true);
    view.setUint32(16, cdOffset, true);
    view.setUint16(20, comment.length, true);
    if (comment.length > 0) out.set(comment, 22);
    return out;
  }

  /** Same part sizes, two different documents. The second parser can be aimed at either copy. */
  function twinArchives(
    safeText: string,
    hiddenText: string,
  ): {
    safeLocals: Uint8Array;
    safeDirectory: Uint8Array;
    hiddenLocals: Uint8Array;
    localEnd: number;
  } {
    const safe = placed(wordPackage(safeText));
    const hidden = placed(wordPackage(hiddenText));
    return {
      safeLocals: concat(safe.locals.map((part) => partLocal(part))),
      safeDirectory: concat(safe.rows.map((row) => centralRecord(row))),
      hiddenLocals: concat(hidden.locals.map((part) => partLocal(part))),
      localEnd: safe.rows.reduce((end, row) => end + partLocal(row).length, 0),
    };
  }

  function absoluteDirectory(text: string, base: number): Uint8Array {
    const { rows } = placed(wordPackage(text));
    return concat(rows.map((row) => centralRecord({ ...row, offset: base + row.offset })));
  }

  it('reads the capped document when a later end record sits in the comment', async () => {
    const safeText = 'capped walk';
    const hiddenText = 'hidden bomb';
    const twin = twinArchives(safeText, hiddenText);
    const prefix = concat([twin.safeLocals, twin.safeDirectory]);
    const hiddenAt = prefix.length + 22;
    const hiddenDirectory = absoluteDirectory(hiddenText, hiddenAt);
    const fake = endRecord(3, hiddenDirectory.length, hiddenAt + twin.localEnd);
    const comment = concat([twin.hiddenLocals, hiddenDirectory, fake, Uint8Array.of(0x11)]);
    const bytes = concat([prefix, endRecord(3, twin.safeDirectory.length, twin.localEnd, comment)]);
    expect(await parseDocument(bytes, DOCX)).toBe(safeText);
  });

  it('reads the capped document when bytes sit between the directory and the end record', async () => {
    const safeText = 'capped walk';
    const hiddenText = 'hidden bomb';
    const twin = twinArchives(safeText, hiddenText);
    const hiddenDirectory = absoluteDirectory(hiddenText, 0);
    const bytes = concat([
      twin.safeLocals,
      twin.safeDirectory,
      twin.hiddenLocals,
      hiddenDirectory,
      endRecord(3, twin.safeDirectory.length, twin.localEnd),
    ]);
    expect(await parseDocument(bytes, DOCX)).toBe(safeText);
  });

  it('refuses a zip whose end record does not finish the file', async () => {
    const { locals, rows } = placed(wordPackage('trail'));
    await expectUnread(
      zipPackage(
        locals,
        rows.map((row) => centralRecord(row)),
        { trailing: Uint8Array.of(0) },
      ),
    );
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
