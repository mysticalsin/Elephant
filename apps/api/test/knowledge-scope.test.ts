/**
 * Worker runtime. A knowledge holder sees another person's item only when it is
 * not the most restrictive confidentiality. Delete stays with the owner and an Admin.
 */
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { signedIn, testApp, testDeps } from './helpers.js';
import { call, clearKnowledge, count, knowledgeForm } from './knowledge-helpers.js';

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  ),
  (char) => char.charCodeAt(0),
);

const JPEG = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAIAAgDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCLAFF/f//Z',
  ),
  (char) => char.charCodeAt(0),
);

beforeEach(clearKnowledge);

async function plantKnowledge(userId: string) {
  await env.DB.prepare(
    `INSERT INTO roles (id, name, system, created_at, updated_at)
     VALUES ('role_knowledge_scope', 'Knowledge scope', 0, 1, 1)
     ON CONFLICT (id) DO NOTHING`,
  ).run();
  await env.DB.prepare(
    `INSERT INTO role_sections (role_id, section) VALUES ('role_knowledge_scope', 'knowledge')
     ON CONFLICT (role_id, section) DO NOTHING`,
  ).run();
  await env.DB.prepare('DELETE FROM user_roles WHERE user_id = ?').bind(userId).run();
  await env.DB.prepare(
    `INSERT INTO user_roles (user_id, role_id, granted_at) VALUES (?, 'role_knowledge_scope', 1)`,
  )
    .bind(userId)
    .run();
}

describe('knowledge item scope', () => {
  it('hides a restrictive item from another holder, and delete stays with the owner or an Admin', async () => {
    const deps = testDeps();
    const app = testApp(deps);
    const owner = await signedIn(deps, 'member');
    const other = await signedIn(deps, 'member');
    const admin = await signedIn(deps, 'admin');
    await plantKnowledge(owner.user.id);
    await plantKnowledge(other.user.id);

    const internal = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: owner.cookie,
      body: knowledgeForm(
        PNG,
        'internal.png',
        {
          title: 'Internal note',
          confidentiality: 'internal',
          ocrText: 'Harbour internal note',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/png',
      ),
    });
    expect(internal.status).toBe(201);
    const internalId = ((await internal.json()) as { item: { id: string; ownerId: string } }).item;
    expect(internalId.ownerId).toBe(owner.user.id);

    const external = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: owner.cookie,
      body: knowledgeForm(
        JPEG,
        'external.jpg',
        {
          title: 'External note',
          confidentiality: 'external',
          ocrText: 'Harbour external note',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/jpeg',
      ),
    });
    expect(external.status).toBe(201);
    const externalId = ((await external.json()) as { item: { id: string } }).item.id;

    const listed = (await (
      await call(app, 'GET', '/api/admin/knowledge/items', { cookie: other.cookie })
    ).json()) as { items: { id: string }[] };
    expect(listed.items.map((item) => item.id)).toEqual([externalId]);
    expect(listed.items.map((item) => item.id)).not.toContain(internalId.id);

    const found = await call(app, 'GET', `/api/admin/knowledge/items/${internalId.id}`, {
      cookie: other.cookie,
    });
    expect(found.status).toBe(404);
    const seen = await call(app, 'GET', `/api/admin/knowledge/items/${externalId}`, {
      cookie: other.cookie,
    });
    expect(seen.status).toBe(200);

    const search = (await (
      await call(app, 'GET', '/api/admin/knowledge/search?q=Harbour', { cookie: other.cookie })
    ).json()) as { hits: { item: { id: string }; snippet: string }[] };
    expect(search.hits.map((hit) => hit.item.id)).toEqual([externalId]);
    expect(search.hits.some((hit) => hit.snippet.includes('internal'))).toBe(false);

    const deniedInternal = await call(
      app,
      'DELETE',
      `/api/admin/knowledge/items/${internalId.id}`,
      {
        cookie: other.cookie,
      },
    );
    expect(deniedInternal.status).toBe(403);
    const deniedExternal = await call(app, 'DELETE', `/api/admin/knowledge/items/${externalId}`, {
      cookie: other.cookie,
    });
    expect(deniedExternal.status).toBe(403);
    expect(await count('SELECT COUNT(*) AS n FROM source_items')).toBe(2);

    const ownerList = (await (
      await call(app, 'GET', '/api/admin/knowledge/items', { cookie: owner.cookie })
    ).json()) as { items: { id: string }[] };
    expect(ownerList.items.map((item) => item.id)).toContain(internalId.id);
    const ownerSearch = (await (
      await call(app, 'GET', '/api/admin/knowledge/search?q=internal', { cookie: owner.cookie })
    ).json()) as { hits: { item: { id: string } }[] };
    expect(ownerSearch.hits.map((hit) => hit.item.id)).toContain(internalId.id);

    const ownerSees = await call(app, 'GET', `/api/admin/knowledge/items/${internalId.id}`, {
      cookie: owner.cookie,
    });
    expect(ownerSees.status).toBe(200);
    const adminSees = await call(app, 'GET', `/api/admin/knowledge/items/${internalId.id}`, {
      cookie: admin.cookie,
    });
    expect(adminSees.status).toBe(200);

    const ownerDeletes = await call(app, 'DELETE', `/api/admin/knowledge/items/${externalId}`, {
      cookie: owner.cookie,
    });
    expect(ownerDeletes.status).toBe(204);
    const adminDeletes = await call(app, 'DELETE', `/api/admin/knowledge/items/${internalId.id}`, {
      cookie: admin.cookie,
    });
    expect(adminDeletes.status).toBe(204);
    expect(await count('SELECT COUNT(*) AS n FROM source_items')).toBe(0);
  });

  it('does not reveal or overwrite a hidden item when the same bytes are uploaded', async () => {
    const deps = testDeps();
    const app = testApp(deps);
    const owner = await signedIn(deps, 'member');
    const other = await signedIn(deps, 'member');
    const admin = await signedIn(deps, 'admin');
    await plantKnowledge(owner.user.id);
    await plantKnowledge(other.user.id);

    const saved = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: owner.cookie,
      body: knowledgeForm(
        PNG,
        'secret.png',
        {
          title: 'Internal note',
          confidentiality: 'internal',
          ocrText: 'Harbour internal note',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/png',
      ),
    });
    expect(saved.status).toBe(201);
    const hidden = ((await saved.json()) as { item: { id: string; ownerId: string } }).item;

    const stolen = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: other.cookie,
      body: knowledgeForm(
        PNG,
        'secret.png',
        {
          title: 'Stolen title',
          confidentiality: 'external',
          ocrText: 'Stolen text',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/png',
      ),
    });
    const stolenBody = (await stolen.json()) as {
      created?: boolean;
      item?: { id: string; ownerId: string; title: string };
    };
    const leaked = JSON.stringify(stolenBody);
    expect(leaked).not.toContain(hidden.id);
    expect(leaked).not.toContain(hidden.ownerId);
    expect(leaked).not.toContain('Internal note');
    expect(stolenBody.item?.id).not.toBe(hidden.id);
    const preview = (
      (await (
        await call(app, 'GET', `/api/admin/knowledge/items/${hidden.id}`, { cookie: owner.cookie })
      ).json()) as { preview: string }
    ).preview;
    expect(preview).toContain('Harbour internal note');
    expect(preview).not.toContain('Stolen');

    const ownerAgain = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: owner.cookie,
      body: knowledgeForm(
        PNG,
        'secret.png',
        {
          title: 'Internal note',
          confidentiality: 'internal',
          ocrText: 'Harbour internal note corrected',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
          ocrCorrected: '1',
        },
        'image/png',
      ),
    });
    expect(ownerAgain.status).toBe(200);
    const ownerBody = (await ownerAgain.json()) as { created: boolean; item: { id: string } };
    expect(ownerBody.created).toBe(false);
    expect(ownerBody.item.id).toBe(hidden.id);

    const adminAgain = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: admin.cookie,
      body: knowledgeForm(
        PNG,
        'secret.png',
        {
          title: 'Internal note',
          confidentiality: 'internal',
          ocrText: 'Harbour internal note corrected',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/png',
      ),
    });
    expect(adminAgain.status).toBe(200);
    const adminBody = (await adminAgain.json()) as { item: { id: string } };
    expect(adminBody.item.id).toBe(hidden.id);
  });

  it('does not treat platform admin on a custom role as an actual Admin', async () => {
    const deps = testDeps();
    const app = testApp(deps);
    const owner = await signedIn(deps, 'member');
    const custom = await signedIn(deps, 'member');
    await plantKnowledge(owner.user.id);
    await env.DB.prepare(
      `INSERT INTO roles (id, name, system, created_at, updated_at)
       VALUES ('role_platform_knowledge', 'Platform knowledge', 0, 1, 1)`,
    ).run();
    for (const section of ['platform.admin', 'knowledge']) {
      await env.DB.prepare(
        `INSERT INTO role_sections (role_id, section) VALUES ('role_platform_knowledge', ?)`,
      )
        .bind(section)
        .run();
    }
    await env.DB.prepare('DELETE FROM user_roles WHERE user_id = ?').bind(custom.user.id).run();
    await env.DB.prepare(
      `INSERT INTO user_roles (user_id, role_id, granted_at) VALUES (?, 'role_platform_knowledge', 1)`,
    )
      .bind(custom.user.id)
      .run();

    const saved = await call(app, 'POST', '/api/admin/knowledge/items', {
      cookie: owner.cookie,
      body: knowledgeForm(
        JPEG,
        'hidden.jpg',
        {
          title: 'Owner only',
          confidentiality: 'internal',
          ocrText: 'Owner only note',
          ocrConfidence: '90',
          ocrPages: JSON.stringify([{ page: 1, confidence: 90 }]),
        },
        'image/jpeg',
      ),
    });
    expect(saved.status).toBe(201);
    const id = ((await saved.json()) as { item: { id: string } }).item.id;
    expect(
      (await call(app, 'GET', `/api/admin/knowledge/items/${id}`, { cookie: custom.cookie })).status,
    ).toBe(404);
    const listed = (await (
      await call(app, 'GET', '/api/admin/knowledge/items', { cookie: custom.cookie })
    ).json()) as { items: { id: string }[] };
    expect(listed.items.map((item) => item.id)).not.toContain(id);
    expect(
      (await call(app, 'DELETE', `/api/admin/knowledge/items/${id}`, { cookie: custom.cookie }))
        .status,
    ).toBe(403);
    expect(await count('SELECT COUNT(*) AS n FROM source_items')).toBe(1);
  });
});
