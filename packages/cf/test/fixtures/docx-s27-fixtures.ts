/**
 * DOCX packages whose JSZip 3.10.2 view inflates past the cap, while the old
 * central-directory view (comment-to-EOF end record, absolute offsets, skip a
 * name that ends in `/`) still sees a small valid document.
 * The oversized part's uncompressed size is declared as 1024. The real inflate is one
 * byte past 32 MiB, and the XML is a document mammoth can read.
 */
import { deflateRawSync } from 'node:zlib';

const OVER = 32 * 1024 * 1024 + 1;
const DECLARED = 1024;
const PHRASE = 'Northwind keeps the regional proposal';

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
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${PHRASE}</w:t></w:r></w:p></w:body></w:document>`,
);

function hugeXml(): Uint8Array {
  const open = new TextEncoder().encode(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>',
  );
  const close = new TextEncoder().encode('</w:t></w:r></w:p></w:body></w:document>');
  const fill = new TextEncoder().encode(`${PHRASE} `);
  const out = new Uint8Array(OVER);
  out.set(open, 0);
  let at = open.length;
  while (at + fill.length <= OVER - close.length) {
    out.set(fill, at);
    at += fill.length;
  }
  out.fill(0x20, at, OVER - close.length);
  out.set(close, OVER - close.length);
  return out;
}

const huge = deflateRawSync(hugeXml());
if (huge.length === 0 || DECLARED / huge.length > 100) {
  throw new Error(`oversized part compresses too well to miss the ratio check (${huge.length})`);
}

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

/** Central name is a directory. The local header names the huge document. A real small document sits beside it. */
export function docxRouteCentralName(): Uint8Array {
  const small = local('word/document.xml', 0, docXml, docXml.length);
  const hidden = local('word/document.xml', 8, huge, DECLARED);
  const locals = concat([small, hidden]);
  const cd = concat([
    central('word/document.xml', 0, docXml.length, docXml.length, 0),
    central('skip/', 8, huge.length, DECLARED, small.length),
  ]);
  return concat([locals, cd, eocd(2, cd.length, locals.length)]);
}

/**
 * The end record's offsets land on a small document when read as absolute.
 * JSZip shifts by the prepended distance and reads the huge document instead.
 */
export function docxRoutePrepended(): Uint8Array {
  const smallLocal = local('word/document.xml', 0, docXml, docXml.length);
  const smallCd = central('word/document.xml', 0, docXml.length, docXml.length, 0);
  const bombLocal = local('word/document.xml', 8, huge, DECLARED);
  const bombCd = central('word/document.xml', 8, huge.length, DECLARED, 0);
  if (smallCd.length !== bombCd.length) throw new Error('central records differ in length');
  const directory = smallCd.length;
  const shifted = bombLocal.length;
  if (smallLocal.length > shifted) throw new Error('small document does not fit before the shift');
  const prefix = concat([smallLocal, new Uint8Array(shifted - smallLocal.length), smallCd]);
  return concat([prefix, bombLocal, bombCd, eocd(1, directory, shifted)]);
}

/**
 * The end record whose comment lands on the last byte lists the small document.
 * The later signature lists the huge document.
 */
export function docxRouteTwoEocd(): Uint8Array {
  const small = local('word/document.xml', 0, docXml, docXml.length);
  const bombOff = small.length;
  const bombLocal = local('word/document.xml', 8, huge, DECLARED);
  const locals = concat([small, bombLocal]);
  const benignCd = central('word/document.xml', 0, docXml.length, docXml.length, 0);
  const bombCd = central('word/document.xml', 8, huge.length, DECLARED, bombOff);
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

/** Local and central uncompressed sizes say 1024. The deflate stream is one byte past 32 MiB. */
export function docxLyingUncompressed(): Uint8Array {
  const body = local('word/document.xml', 8, huge, DECLARED);
  const cd = central('word/document.xml', 8, huge.length, DECLARED, 0);
  return concat([body, cd, eocd(1, cd.length, body.length)]);
}
