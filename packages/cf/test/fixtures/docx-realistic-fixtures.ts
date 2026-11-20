/**
 * Synthetic DOCX packages used to see what a real bid file inflates to.
 * No customer content. The text file is about 120 pages of headings, paragraphs
 * and tables. The image file stores incompressible media near the 25 MiB upload.
 */
import JSZip from 'jszip';

const WORDS = [
  'Northwind',
  'keeps',
  'the',
  'regional',
  'proposal',
  'for',
  'the',
  'harbour',
  'office',
  'and',
  'lists',
  'the',
  'price',
  'schedule',
  'the',
  'crew',
  'rotation',
  'and',
  'the',
  'spare',
  'parts',
];

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;

const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="BodyText"><w:name w:val="Body Text"/></w:style>
  <w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>
</w:styles>`;

const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
</w:numbering>`;

const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

function sentence(n: number, i: number): string {
  const words = Array.from({ length: 28 }, (_, k) => WORDS[(n * 17 + i * 13 + k) % WORDS.length]);
  const token = `${n.toString(16)}-${i.toString(16)}-${(n * 997 + i * 13).toString(16)}`;
  return `Page ${n} paragraph ${i} ref ${token}. ${words.join(' ')}.`;
}

function pageXml(n: number): string {
  const paras = Array.from(
    { length: 8 },
    (_, i) =>
      `<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>${sentence(n, i)}</w:t></w:r></w:p>`,
  ).join('');
  const rows = Array.from({ length: 4 }, (_, r) => {
    const cells = Array.from(
      { length: 4 },
      (_, c) => `<w:tc><w:p><w:r><w:t>R${r}C${c} ${sentence(n, r + c)}</w:t></w:r></w:p></w:tc>`,
    ).join('');
    return `<w:tr>${cells}</w:tr>`;
  }).join('');
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Section ${n}</w:t></w:r></w:p>${paras}<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr>${rows}</w:tbl>`;
}

export async function docxLongProposal(): Promise<Uint8Array> {
  const pages = Array.from({ length: 120 }, (_, i) => pageXml(i + 1)).join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${pages}<w:sectPr/></w:body></w:document>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', styles);
  zip.file('word/numbering.xml', numbering);
  zip.file('word/_rels/document.xml.rels', documentRels);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Incompressible media totalling 24 MiB, plus a one-sentence document. */
export async function docxManyImages(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Northwind keeps the regional proposal</w:t></w:r></w:p></w:body></w:document>`,
  );
  zip.file('word/styles.xml', styles);
  zip.file('word/_rels/document.xml.rels', documentRels);
  const chunk = 1024 * 1024;
  for (let i = 0; i < 24; i++) {
    const raw = new Uint8Array(chunk);
    for (let j = 0; j < raw.length; j++) raw[j] = (j * 17 + i) & 0xff;
    zip.file(`word/media/img${i}.jpeg`, raw);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

export async function inflatedParts(
  bytes: Uint8Array,
): Promise<{ total: number; largest: number }> {
  const loaded = await JSZip.loadAsync(bytes);
  let total = 0;
  let largest = 0;
  for (const name of Object.keys(loaded.files)) {
    const file = loaded.file(name);
    if (!file || file.dir) continue;
    const data = await file.async('uint8array');
    total += data.byteLength;
    if (data.byteLength > largest) largest = data.byteLength;
  }
  return { total, largest };
}
