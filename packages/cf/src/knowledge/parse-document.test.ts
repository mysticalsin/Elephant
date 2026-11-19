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
});
