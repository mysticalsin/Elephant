/**
 * Uploads whose JSZip view inflates past the cap even when the old cap's view does not.
 * Each one must be refused, and nothing may be stored.
 */
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  docxLyingUncompressed,
  docxRouteCentralName,
  docxRoutePrepended,
  docxRouteTwoEocd,
} from '../../../packages/cf/test/fixtures/docx-s27-fixtures.js';
import { call, clearKnowledge, count, knowledgeApp, knowledgeForm } from './knowledge-helpers.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

beforeEach(clearKnowledge);

async function expectCapped(bytes: Uint8Array, name: string) {
  const { app, admin } = await knowledgeApp();
  const res = await call(app, 'POST', '/api/admin/knowledge/items', {
    cookie: admin.cookie,
    body: knowledgeForm(bytes, name, {}, DOCX),
  });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: { code: 'validation', message: 'That file is too large' },
  });
  expect(await count('SELECT count(*) AS n FROM source_items')).toBe(0);
  const stored = await env.BUCKET.list({ prefix: 'knowledge/' });
  expect(stored.objects).toEqual([]);
}

describe('docx cap follows JSZip', () => {
  it('rejects a docx whose central-directory name hides the local part', async () => {
    await expectCapped(docxRouteCentralName(), 'central-name.docx');
  }, 60_000);

  it('rejects a docx with two end-of-central-directory records', async () => {
    await expectCapped(docxRouteTwoEocd(), 'two-eocd.docx');
  }, 60_000);

  it('rejects a docx with bytes prepended before the zip', async () => {
    await expectCapped(docxRoutePrepended(), 'prepended.docx');
  }, 60_000);

  it('rejects a docx whose uncompressed size is a lie', async () => {
    await expectCapped(docxLyingUncompressed(), 'lied-size.docx');
  }, 60_000);
});
