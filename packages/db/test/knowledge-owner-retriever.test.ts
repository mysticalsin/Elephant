import { UPLOAD_SOURCE_ID, UPLOAD_TENANT_ID, newId } from '@vision/core';
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, knowledge, users, type Db } from '../src/index.js';

const db: Db = createDb(env.DB);

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM knowledge_chunks'),
    env.DB.prepare('DELETE FROM item_versions'),
    env.DB.prepare('DELETE FROM source_items'),
    env.DB.prepare('DELETE FROM audit_log'),
    env.DB.prepare('DELETE FROM knowledge_sources'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM user_roles'),
    env.DB.prepare('DELETE FROM users'),
  ]);
});

describe('knowledge owner and retriever', () => {
  it('keeps the retriever on the version when the owner is someone else', async () => {
    const at = 1_700_000_000_000;
    const owner = await users.create(db, {
      email: 'owner@mantu.com',
      role: 'member',
      createdAt: at,
    });
    const retriever = await users.create(db, {
      email: 'retriever@mantu.com',
      role: 'member',
      createdAt: at + 1,
    });
    const versionId = newId(at + 2);
    const outcome = await knowledge.insertKnowledgeItem(
      db,
      {
        id: newId(at + 3),
        versionId,
        byteSize: 4,
        mediaType: 'text/plain',
        actorId: owner.id,
        at,
        item: {
          text: 'Harbour note',
          kind: 'proposal',
          label: 'sales_knowledge',
          client: null,
          sector: null,
          year: null,
          provenance: {
            adapter: 'upload',
            tenantId: UPLOAD_TENANT_ID,
            sourceId: UPLOAD_SOURCE_ID,
            locator: {
              adapter: 'upload',
              filename: 'note.txt',
              mediaType: 'text/plain',
              byteSize: 4,
            },
            title: 'Harbour note',
            webUrl: null,
            author: null,
            sourceModifiedAt: null,
            retrievedAt: at,
            retrievedBy: retriever.id,
            contentSha256: 'a'.repeat(64),
            rights: {
              status: 'unreviewed',
              audience: null,
              channels: [],
              expiresAt: null,
              reviewDueAt: null,
            },
            confidentiality: 'internal',
            region: null,
          },
        },
      },
      {
        actorType: 'user',
        actorId: owner.id,
        action: 'knowledge.create',
        targetType: 'knowledge_item',
        at,
      },
    );
    expect(outcome).toBe('created');
    const version = await env.DB.prepare(
      'SELECT retrieved_by AS retrievedBy FROM item_versions WHERE id = ?',
    )
      .bind(versionId)
      .first<{ retrievedBy: string }>();
    expect(version?.retrievedBy).toBe(retriever.id);
    expect(version?.retrievedBy).not.toBe(owner.id);
  });
});
