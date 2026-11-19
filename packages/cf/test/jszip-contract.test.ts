/**
 * The DOCX cap reads JSZip's own entry list. That list is not a public type, so the
 * installed copy has to stay the one this shape was checked against.
 */
import { createRequire } from 'node:module';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const ZipEntries = require('jszip/lib/zipEntries.js') as new (options: {
  decodeFileName: (data: Uint8Array) => string;
}) => {
  files: {
    fileNameStr: string;
    dir: boolean;
    compressedSize: number;
    uncompressedSize: number;
    decompressed: {
      compressedContent: Uint8Array | string;
      compression: { magic: string };
    };
  }[];
  load(data: Uint8Array): void;
};

describe('jszip internal contract', () => {
  it('is exactly 3.10.2 for our package and the installed copy', () => {
    const ours = require('../../package.json') as { dependencies: { jszip: string } };
    const installed = require('jszip/package.json') as { version: string };
    expect(ours.dependencies.jszip).toBe('3.10.2');
    expect(installed.version).toBe('3.10.2');
  });

  it('still exposes the entry fields the cap reads', () => {
    const payload = deflateRawSync(new Uint8Array([1, 2, 3, 4]));
    const name = new TextEncoder().encode('word/document.xml');
    const local = new Uint8Array(30 + name.length + payload.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(8, 8, true);
    view.setUint32(18, payload.length, true);
    view.setUint32(22, 4, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(payload, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cd = new DataView(central.buffer);
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(10, 8, true);
    cd.setUint32(20, payload.length, true);
    cd.setUint32(24, 4, true);
    cd.setUint16(28, name.length, true);
    central.set(name, 46);
    const eocd = new Uint8Array(22);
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

    const zip = new ZipEntries({ decodeFileName: (data) => new TextDecoder().decode(data) });
    zip.load(bytes);
    expect(zip.files).toHaveLength(1);
    const entry = zip.files[0];
    expect(entry).toBeDefined();
    if (!entry) throw new Error('missing entry');
    expect(entry.fileNameStr).toBe('word/document.xml');
    expect(typeof entry.dir).toBe('boolean');
    expect(entry.compressedSize).toBe(payload.length);
    expect(entry.uncompressedSize).toBe(4);
    expect(entry.decompressed.compression.magic).toBe('\u0008\u0000');
    const raw = entry.decompressed.compressedContent;
    expect(typeof raw === 'string' ? raw.length : raw.byteLength).toBe(payload.length);
  });
});
