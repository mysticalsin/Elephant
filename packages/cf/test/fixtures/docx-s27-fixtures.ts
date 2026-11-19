/**
 * Byte-level DOCX packages whose JSZip 3.10.2 view is not the cap's old view.
 * Each one inflates past 32 MiB while the central-directory uncompressed size
 * that the old cap would trust stays at 1024.
 */
import { deflateRawSync } from 'node:zlib';

const BOMB_PLAIN = 33 * 1024 * 1024;
const DECLARED = 1024;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function u16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function u32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

const docXml = new TextEncoder().encode(
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Northwind keeps the regional proposal</w:t></w:r></w:p></w:body></w:document>',
);

function local(name: string, method: number, data: Uint8Array, uncompressed: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + nameBytes.length + data.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x04034b50);
  u16(view, 4, 20);
  u16(view, 8, method);
  u32(view, 18, data.length);
  u32(view, 22, uncompressed);
  u16(view, 26, nameBytes.length);
  out.set(nameBytes, 30);
  out.set(data, 30 + nameBytes.length);
  return out;
}

function central(
  name: string,
  method: number,
  compressed: number,
  uncompressed: number,
  offset: number,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const out = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x02014b50);
  u16(view, 4, 20);
  u16(view, 6, 20);
  u16(view, 10, method);
  u32(view, 20, compressed);
  u32(view, 24, uncompressed);
  u16(view, 28, nameBytes.length);
  u32(view, 42, offset);
  out.set(nameBytes, 46);
  return out;
}

function eocd(
  count: number,
  cdSize: number,
  cdOffset: number,
  comment = new Uint8Array(),
): Uint8Array {
  const out = new Uint8Array(22 + comment.length);
  const view = new DataView(out.buffer);
  u32(view, 0, 0x06054b50);
  u16(view, 8, count);
  u16(view, 10, count);
  u32(view, 12, cdSize);
  u32(view, 16, cdOffset);
  u16(view, 20, comment.length);
  out.set(comment, 22);
  return out;
}

function bomb(): Uint8Array {
  return deflateRawSync(new Uint8Array(BOMB_PLAIN));
}

/** Central-directory name is a directory. The local header names word/document.xml. */
export function docxRouteCentralName(): Uint8Array {
  const payload = bomb();
  const body = local('word/document.xml', 8, payload, DECLARED);
  const cd = central('skip/', 8, payload.length, DECLARED, 0);
  return concat([body, cd, eocd(1, cd.length, body.length)]);
}

/** Bytes before the zip. JSZip shifts local offsets; a zero-based reader does not. */
export function docxRoutePrepended(): Uint8Array {
  const payload = bomb();
  const doc = local('word/document.xml', 0, docXml, docXml.length);
  const bombOff = doc.length;
  const bombLocal = local('word/media/bomb.bin', 8, payload, DECLARED);
  const locals = concat([doc, bombLocal]);
  const cd = concat([
    central('word/document.xml', 0, docXml.length, docXml.length, 0),
    central('word/media/bomb.bin', 8, payload.length, DECLARED, bombOff),
  ]);
  const inner = concat([locals, cd, eocd(2, cd.length, locals.length)]);
  const pad = new Uint8Array(32);
  pad.set(new TextEncoder().encode('PK-PREAMBLE-NOT-A-LOCAL-HDR'));
  return concat([pad, inner]);
}

/**
 * Two end-of-central-directory records. The one that ends at the last byte lists
 * only the small document. The later signature lists the bomb and does not end
 * at the last byte.
 */
export function docxRouteTwoEocd(): Uint8Array {
  const payload = bomb();
  const doc = local('word/document.xml', 0, docXml, docXml.length);
  const bombOff = doc.length;
  const bombLocal = local('word/media/bomb.bin', 8, payload, DECLARED);
  const locals = concat([doc, bombLocal]);
  const benignCd = central('word/document.xml', 0, docXml.length, docXml.length, 0);
  const bombCd = central('word/media/bomb.bin', 8, payload.length, DECLARED, bombOff);
  const benignAt = locals.length;
  const bombCdAt = benignAt + benignCd.length + 22;
  const fakeAt = bombCdAt + bombCd.length;
  const trailing = new Uint8Array([1, 2, 3, 4]);
  const end = fakeAt + 22 + trailing.length;
  const benignCommentLen = end - (benignAt + benignCd.length + 22);
  const benignHeader = eocd(1, benignCd.length, benignAt, new Uint8Array(benignCommentLen)).slice(
    0,
    22,
  );
  const fake = eocd(1, bombCd.length, bombCdAt);
  return concat([locals, benignCd, benignHeader, bombCd, fake, trailing]);
}
