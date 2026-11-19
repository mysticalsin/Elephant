import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DOCX_PART_CAP,
  deflatePayload,
  docxWithDataDescriptor,
  docxWithZip64Extra,
} from '../../../packages/cf/test/fixtures/docx-cap-fixtures.js';
import { docxFixture } from '../../../packages/cf/src/knowledge/fixtures.js';
import { call, clearKnowledge, count, knowledgeApp, knowledgeForm } from './knowledge-helpers.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function findEocd(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.byteLength - (22 + 0xffff));
  for (let i = bytes.byteLength - 22; i >= start; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const comment = view.getUint16(i + 20, true);
    if (i + 22 + comment === bytes.byteLength) return i;
  }
  throw new Error('zip has no central directory');
}

function eocd(entries: number, cdSize: number, cdOffset: number): Uint8Array {
  const out = new Uint8Array(22);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, entries, true);
  view.setUint16(10, entries, true);
  view.setUint32(12, cdSize, true);
  view.setUint32(16, cdOffset, true);
  return out;
}

/** Extra central-directory records. The local headers of the fixture stay as they are. */
function extraCentralEntries(bytes: Uint8Array, copies: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdAt = findEocd(bytes);
  const cdOffset = view.getUint32(eocdAt + 16, true);
  const count = view.getUint16(eocdAt + 10, true);
  const nameLen = view.getUint16(cdOffset + 28, true);
  const extraLen = view.getUint16(cdOffset + 30, true);
  const commentLen = view.getUint16(cdOffset + 32, true);
  const first = bytes.slice(cdOffset, cdOffset + 46 + nameLen + extraLen + commentLen);
  const extras = concat(Array.from({ length: copies }, () => first));
  const cdSize = eocdAt - cdOffset;
  return concat([
    bytes.slice(0, eocdAt),
    extras,
    eocd(count + copies, cdSize + extras.length, cdOffset),
  ]);
}

beforeEach(clearKnowledge);

describe('docx upload caps', () => {
  it('stores nothing when the central directory lists too many entries', async () => {
    const { app, admin } = await knowledgeApp();
    const res = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: admin.cookie,
      body: knowledgeForm(extraCentralEntries(docxFixture(), 300), 'notes.docx', {}, DOCX),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: 'validation', message: 'That file is too large' },
    });
    expect(await count('SELECT count(*) AS n FROM source_items')).toBe(0);
    const stored = await env.BUCKET.list({ prefix: 'knowledge/' });
    expect(stored.objects).toEqual([]);
  });

  it('stores nothing for a data-descriptor docx just over the part cap', async () => {
    const { compressed, inflated, crc } = deflatePayload(DOCX_PART_CAP + 1);
    expect(inflated).toBe(DOCX_PART_CAP + 1);
    await expectStored(await docxWithDataDescriptor(compressed, inflated, crc), false);
  }, 60_000);

  it('stores a data-descriptor docx just under the part cap', async () => {
    const { compressed, inflated, crc } = deflatePayload(DOCX_PART_CAP);
    expect(inflated).toBe(DOCX_PART_CAP);
    await expectStored(await docxWithDataDescriptor(compressed, inflated, crc), true);
  }, 60_000);

  it('stores nothing for a zip64-extra docx just over the part cap', async () => {
    const { compressed, inflated } = deflatePayload(DOCX_PART_CAP + 1);
    expect(inflated).toBe(DOCX_PART_CAP + 1);
    await expectStored(await docxWithZip64Extra(compressed, inflated), false);
  }, 60_000);

  it('stores a zip64-extra docx just under the part cap', async () => {
    const { compressed, inflated } = deflatePayload(DOCX_PART_CAP);
    expect(inflated).toBe(DOCX_PART_CAP);
    await expectStored(await docxWithZip64Extra(compressed, inflated), true);
  }, 60_000);
});

async function expectStored(bytes: Uint8Array, accepted: boolean) {
  const { app, admin } = await knowledgeApp();
  const res = await call(app, 'POST', '/api/admin/knowledge/items', {
    cookie: admin.cookie,
    body: knowledgeForm(bytes, 'notes.docx', {}, DOCX),
  });
  if (!accepted) {
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: 'validation', message: 'That file is too large' },
    });
    expect(await count('SELECT count(*) AS n FROM source_items')).toBe(0);
    const stored = await env.BUCKET.list({ prefix: 'knowledge/' });
    expect(stored.objects).toEqual([]);
    return;
  }
  expect(res.status).toBe(201);
  expect(await count('SELECT count(*) AS n FROM source_items')).toBe(1);
}
