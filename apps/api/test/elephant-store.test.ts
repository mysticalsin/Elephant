import { createExecutionContext, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { BASE64URL_256BIT, SECTIONS } from '@vision/core';
import {
  MIGRATIONS_BUNDLE,
  adminLinks,
  createDb,
  isForeignKeyViolation,
  isUniqueViolation,
  recordAudit,
  users,
} from '@vision/db';
import {
  ElephantStore,
  createDurableD1,
  createDurableStorage,
  splitSqlStatements,
  type DurableBatchStatement,
  type DurableGetInit,
  type DurableQueryResult,
  type DurableRawResult,
  type SqlParam,
} from '../src/elephant-store.js';
import type { ElephantEnv } from '../src/env.js';
import worker, { ElephantStore as ExportedElephantStore } from '../src/worker.js';
import { csrfHeaders, ORIGIN, testApp, testConfig } from './helpers.js';

const START = 1_700_000_000_000;
const MIN = 60_000;
const CHUNK_SIZE = 512 * 1024;

const TONY = 'tony.walteur@gmail.com';
const VINCENT = 'vincent@partner.example';
const MEMBER = 'member@partner.example';

const PRIVATE_LOCKDOWN_VARS = {
  BOOTSTRAP_ADMIN_EMAIL: TONY,
  ALLOWED_EMAILS: `${TONY},${VINCENT},${MEMBER}`,
  ADMIN_EMAILS: `${TONY},${VINCENT}`,
  PRIVATE_ONLY: 'true',
};

const enc = new TextEncoder();

async function drainText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

async function drainBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function streamOf(...chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(typeof c === 'string' ? enc.encode(c) : c);
      }
      controller.close();
    },
  });
}

/**
 * Builds a mock `DurableObjectNamespace<ElephantStore>` whose SQL RPC methods delegate to the
 * workerd test D1 binding (`env.DB`), allowing full Drizzle ORM + Worker integration tests
 * without modifying `wrangler.test.jsonc`.
 */
function createD1BackedStoreNamespace(d1: D1Database): DurableObjectNamespace<ElephantStore> {
  const objects = new Map<
    string,
    { contentType: string; etag: string; size: number; chunks: ArrayBuffer[] }
  >();
  const staged = new Map<string, Map<number, ArrayBuffer>>();
  const multiparts = new Map<
    string,
    {
      key: string;
      contentType: string;
      parts: Map<number, { etag: string; size: number; chunks: ArrayBuffer[] }>;
    }
  >();

  const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  };

  const stub = {
    async dbQuery(sql: string, params: SqlParam[]): Promise<DurableQueryResult> {
      const res = await d1.prepare(sql).bind(...params).all<Record<string, SqlParam>>();
      return {
        results: res.results,
        meta: {
          duration: res.meta.duration,
          size_after: res.meta.size_after,
          rows_read: res.meta.rows_read,
          rows_written: res.meta.rows_written,
          last_row_id: res.meta.last_row_id,
          changed_db: res.meta.changed_db,
          changes: res.meta.changes,
        },
      };
    },
    async dbRaw(
      sql: string,
      params: SqlParam[],
      includeColumnNames: boolean,
    ): Promise<DurableRawResult> {
      const stmt = d1.prepare(sql).bind(...params);
      if (includeColumnNames) {
        const [names, ...rows] = await stmt.raw<SqlParam[]>({ columnNames: true });
        return { columnNames: names ?? [], rows };
      }
      const rows = await stmt.raw<SqlParam[]>();
      return { columnNames: [], rows };
    },
    async dbBatch(statements: DurableBatchStatement[]): Promise<DurableQueryResult[]> {
      if (statements.length === 0) return [];
      const prepared = statements.map((s) => d1.prepare(s.sql).bind(...s.params));
      const results = await d1.batch<Record<string, SqlParam>>(prepared);
      return results.map((res) => ({
        results: res.results,
        meta: {
          duration: res.meta.duration,
          size_after: res.meta.size_after,
          rows_read: res.meta.rows_read,
          rows_written: res.meta.rows_written,
          last_row_id: res.meta.last_row_id,
          changed_db: res.meta.changed_db,
          changes: res.meta.changes,
        },
      }));
    },
    async dbExec(sql: string): Promise<D1ExecResult> {
      const statements = splitSqlStatements(sql);
      const start = Date.now();
      for (const stmt of statements) {
        await d1.prepare(stmt).run();
      }
      return { count: statements.length, duration: Date.now() - start };
    },
    storagePutInline(key: string, contentType: string, etag: string, data: ArrayBuffer): void {
      const bytes = new Uint8Array(data);
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
        chunks.push(toArrayBuffer(bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.byteLength))));
      }
      objects.set(key, { contentType, etag, size: bytes.byteLength, chunks });
    },
    storageStageChunk(stageId: string, chunkIndex: number, data: ArrayBuffer): void {
      let map = staged.get(stageId);
      if (!map) {
        map = new Map();
        staged.set(stageId, map);
      }
      map.set(chunkIndex, data);
    },
    storageAbortStaged(stageId: string): void {
      staged.delete(stageId);
    },
    storageCommitStagedObject(
      stageId: string,
      key: string,
      contentType: string,
      etag: string,
      size: number,
      chunkCount: number,
    ): void {
      const map = staged.get(stageId) ?? new Map<number, ArrayBuffer>();
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i < chunkCount; i += 1) {
        const chunk = map.get(i);
        if (!chunk) throw new Error(`Missing staged chunk ${i}`);
        chunks.push(chunk);
      }
      objects.set(key, { contentType, etag, size, chunks });
      staged.delete(stageId);
    },
    storageHead(key: string) {
      const obj = objects.get(key);
      if (!obj) return null;
      return { size: obj.size, contentType: obj.contentType, etag: obj.etag };
    },
    storageGetInit(
      key: string,
      range?: { offset: number; length?: number } | { suffix: number },
    ): DurableGetInit | null {
      const obj = objects.get(key);
      if (!obj) return null;
      const info = { size: obj.size, contentType: obj.contentType, etag: obj.etag };
      let resolved: { offset: number; length: number } | undefined;
      if (range) {
        if ('suffix' in range) {
          const length = Math.min(Math.max(0, Math.floor(range.suffix)), obj.size);
          resolved = { offset: obj.size - length, length };
        } else {
          const offset = Math.min(Math.max(0, Math.floor(range.offset)), obj.size);
          const avail = obj.size - offset;
          const length =
            range.length !== undefined ? Math.min(Math.max(0, Math.floor(range.length)), avail) : avail;
          resolved = { offset, length };
        }
      }
      const offset = resolved ? resolved.offset : 0;
      const length = resolved ? resolved.length : obj.size;
      if (length === 0) {
        return { info, ...(resolved ? { range: resolved } : {}), inlineData: new ArrayBuffer(0) };
      }
      const startChunk = Math.floor(offset / CHUNK_SIZE);
      const endChunk = Math.floor((offset + length - 1) / CHUNK_SIZE);
      const firstChunkOffset = offset - startChunk * CHUNK_SIZE;
      if (startChunk === endChunk) {
        const chunk = obj.chunks[startChunk];
        if (!chunk) throw new Error('Corrupt chunk');
        const slice = new Uint8Array(chunk).subarray(firstChunkOffset, firstChunkOffset + length);
        return {
          info,
          ...(resolved ? { range: resolved } : {}),
          inlineData: toArrayBuffer(slice),
        };
      }
      return {
        info,
        ...(resolved ? { range: resolved } : {}),
        startChunk,
        endChunk,
        firstChunkOffset,
        byteLength: length,
      };
    },
    storageGetChunk(key: string, chunkIndex: number): ArrayBuffer | null {
      return objects.get(key)?.chunks[chunkIndex] ?? null;
    },
    storageDelete(key: string): void {
      objects.delete(key);
    },
    storageDeletePrefix(prefix: string): void {
      for (const key of [...objects.keys()]) {
        if (key.startsWith(prefix)) objects.delete(key);
      }
    },
    storageList(prefix: string): { key: string; size: number }[] {
      return [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, obj]) => ({ key, size: obj.size }));
    },
    storageCreateMultipart(key: string, contentType: string): string {
      const id = `mp-${multiparts.size + 1}`;
      multiparts.set(id, { key, contentType, parts: new Map() });
      return id;
    },
    storageUploadPartInline(
      key: string,
      uploadId: string,
      partNumber: number,
      etag: string,
      data: ArrayBuffer,
    ): void {
      const mp = multiparts.get(uploadId);
      if (!mp || mp.key !== key) throw new Error('Multipart upload not found');
      const bytes = new Uint8Array(data);
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
        chunks.push(toArrayBuffer(bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.byteLength))));
      }
      mp.parts.set(partNumber, { etag, size: bytes.byteLength, chunks });
    },
    storageCommitStagedPart(
      stageId: string,
      key: string,
      uploadId: string,
      partNumber: number,
      etag: string,
      size: number,
      chunkCount: number,
    ): void {
      const mp = multiparts.get(uploadId);
      if (!mp || mp.key !== key) throw new Error('Multipart upload not found');
      const map = staged.get(stageId) ?? new Map<number, ArrayBuffer>();
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i < chunkCount; i += 1) {
        const chunk = map.get(i);
        if (!chunk) throw new Error(`Missing staged part chunk ${i}`);
        chunks.push(chunk);
      }
      mp.parts.set(partNumber, { etag, size, chunks });
      staged.delete(stageId);
    },
    storageCompleteMultipart(
      key: string,
      uploadId: string,
      parts: { partNumber: number; etag: string }[],
      finalEtag: string,
    ): void {
      const mp = multiparts.get(uploadId);
      if (!mp || mp.key !== key) throw new Error('Multipart upload not found');
      const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      let totalSize = 0;
      const buffers: Uint8Array[] = [];
      for (const reqPart of ordered) {
        const stored = mp.parts.get(reqPart.partNumber);
        if (!stored || stored.etag !== reqPart.etag) {
          throw new Error(`Invalid part ${reqPart.partNumber}`);
        }
        totalSize += stored.size;
        for (const c of stored.chunks) buffers.push(new Uint8Array(c));
      }
      const combined = new Uint8Array(totalSize);
      let offset = 0;
      for (const b of buffers) {
        combined.set(b, offset);
        offset += b.byteLength;
      }
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i < combined.byteLength; i += CHUNK_SIZE) {
        chunks.push(toArrayBuffer(combined.subarray(i, Math.min(i + CHUNK_SIZE, combined.byteLength))));
      }
      objects.set(key, { contentType: mp.contentType, etag: finalEtag, size: totalSize, chunks });
      multiparts.delete(uploadId);
    },
    storageAbortMultipart(key: string, uploadId: string): void {
      const mp = multiparts.get(uploadId);
      if (mp && mp.key === key) multiparts.delete(uploadId);
    },
  };

  return {
    idFromName(name: string) {
      return { toString: () => name, equals: () => true, name } as unknown as DurableObjectId;
    },
    get() {
      return stub as unknown as DurableObjectStub<ElephantStore>;
    },
  } as unknown as DurableObjectNamespace<ElephantStore>;
}

beforeEach(async () => {
  await env.DB.batch(
    ['sessions', 'otp_challenges', 'dev_outbox', 'rate_limits', 'audit_log', 'users'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await env.DB.prepare(
    `INSERT OR IGNORE INTO allowed_domains (domain, created_at) VALUES ('mantu.com', 1)`,
  ).run();
});

// ------------------------------------------------------------------ Migrations bundle & SQL splitter

describe('MIGRATIONS_BUNDLE & splitSqlStatements', () => {
  it('bundles all 36 migrations in ascending idx order from 0001_init to 0040_rain_rebrand', () => {
    expect(MIGRATIONS_BUNDLE.length).toBe(36);
    expect(MIGRATIONS_BUNDLE[0]?.tag).toBe('0001_init');
    expect(MIGRATIONS_BUNDLE.at(-1)?.tag).toBe('0040_rain_rebrand');
    for (let i = 1; i < MIGRATIONS_BUNDLE.length; i += 1) {
      expect(MIGRATIONS_BUNDLE[i]!.idx).toBeGreaterThan(MIGRATIONS_BUNDLE[i - 1]!.idx);
    }
    for (const migration of MIGRATIONS_BUNDLE) {
      const stmts = splitSqlStatements(migration.sql);
      expect(stmts.length, `${migration.tag} should yield statements`).toBeGreaterThan(0);
      for (const stmt of stmts) {
        expect(stmt).not.toContain('--> statement-breakpoint');
      }
    }
  });

  it('keeps CREATE TRIGGER BEGIN ... END; blocks intact across semicolons and CASE expressions', () => {
    const fts = MIGRATIONS_BUNDLE.find((m) => m.tag === '0002_fts');
    expect(fts).toBeDefined();
    const ftsStmts = splitSqlStatements(fts!.sql);
    expect(ftsStmts).toHaveLength(4);
    expect(ftsStmts[0]).toMatch(/^CREATE VIRTUAL TABLE `search_fts`/);
    expect(ftsStmts[1]).toMatch(/^CREATE TRIGGER `search_chunks_ai`[\s\S]*END$/);
    expect(ftsStmts[2]).toMatch(/^CREATE TRIGGER `search_chunks_ad`[\s\S]*END$/);
    expect(ftsStmts[3]).toMatch(/^CREATE TRIGGER `search_chunks_au`[\s\S]*END$/);

    const customTrigger = `
      -- Leading comment
      CREATE TEMP TRIGGER trig_case AFTER UPDATE ON t BEGIN
        UPDATE x SET y = CASE WHEN new.a > 0 THEN 'a;b' ELSE 'c;d' END WHERE id = new.id;
        INSERT INTO log VALUES ('done;');
      END;
      SELECT 1;
    `;
    const customStmts = splitSqlStatements(customTrigger);
    expect(customStmts).toHaveLength(2);
    expect(customStmts[0]).toMatch(/^CREATE TEMP TRIGGER trig_case[\s\S]*END$/);
    expect(customStmts[1]).toBe('SELECT 1');
  });

  it('strips leading comments so PRAGMA foreign_keys=OFF in 0020_mantu_page is cleanly isolated', () => {
    const mantu = MIGRATIONS_BUNDLE.find((m) => m.tag === '0020_mantu_page');
    expect(mantu).toBeDefined();
    const stmts = splitSqlStatements(mantu!.sql);
    expect(stmts[0]).toBe('PRAGMA foreign_keys=OFF');
    expect(stmts.at(-1)).toBe('PRAGMA foreign_keys=ON');
    expect(stmts.some((s) => s.includes('CASE `page_id`'))).toBe(true);
  });
});

// ------------------------------------------------------------------ Durable D1 adapter

describe('createDurableD1 adapter + Drizzle ORM compatibility', () => {
  it('supports prepare, immutable bind, all, first(colName), raw(columnNames), run meta, batch, exec, and withSession', async () => {
    const ns = createD1BackedStoreNamespace(env.DB);
    const d1 = createDurableD1(ns);

    const insert = d1.prepare(
      `INSERT INTO otp_challenges (id, purpose, email, share_id, code_hash, attempts, expires_at, consumed_at, created_at)
       VALUES (?, 'staff', ?, ?, ?, ?, ?, ?, ?)`,
    );
    // Reuse the same prepared statement with two different .bind() calls (must stay immutable)
    const batchResults = await d1.batch([
      insert.bind('C1', 'a@example.test', undefined, 'h1', 0, START + MIN, null, START),
      insert.bind('C2', 'b@example.test', null, 'h2', true, START + MIN, undefined, START),
    ]);
    expect(batchResults).toHaveLength(2);
    expect(batchResults[0]?.success).toBe(true);
    expect(batchResults[0]?.meta.changes).toBe(1);

    const all = await d1
      .prepare('SELECT id, email, share_id, attempts FROM otp_challenges ORDER BY id')
      .all<{ id: string; email: string; share_id: string | null; attempts: number }>();
    expect(all.success).toBe(true);
    expect(all.results).toEqual([
      { id: 'C1', email: 'a@example.test', share_id: null, attempts: 0 },
      { id: 'C2', email: 'b@example.test', share_id: null, attempts: 1 },
    ]);

    const firstRow = await d1
      .prepare('SELECT id, attempts FROM otp_challenges WHERE id = ?')
      .bind('C1')
      .first<{ id: string; attempts: number }>();
    expect(firstRow).toEqual({ id: 'C1', attempts: 0 });

    // Column lookup preserves falsy 0 value and returns null when no rows exist
    expect(
      await d1.prepare('SELECT attempts FROM otp_challenges WHERE id = ?').bind('C1').first('attempts'),
    ).toBe(0);
    expect(
      await d1.prepare('SELECT id FROM otp_challenges WHERE id = ?').bind('MISSING').first(),
    ).toBeNull();
    await expect(
      d1.prepare('SELECT id FROM otp_challenges WHERE id = ?').bind('C1').first('nonexistent'),
    ).rejects.toThrow(/D1_COLUMN_NOTFOUND/);

    // raw() without and with columnNames: true
    const rawRows = await d1
      .prepare('SELECT id, email FROM otp_challenges ORDER BY id')
      .raw<[string, string]>();
    expect(rawRows).toEqual([
      ['C1', 'a@example.test'],
      ['C2', 'b@example.test'],
    ]);

    const rawWithCols = await d1
      .prepare('SELECT id, email FROM otp_challenges ORDER BY id')
      .raw<[string, string]>({ columnNames: true });
    expect(rawWithCols).toEqual([
      ['id', 'email'],
      ['C1', 'a@example.test'],
      ['C2', 'b@example.test'],
    ]);

    // run() reports exact changes count
    const deleted = await d1.prepare('DELETE FROM otp_challenges WHERE id = ?').bind('C1').run();
    expect(deleted.success).toBe(true);
    expect(deleted.meta.changes).toBe(1);

    // exec() executes multi-statement SQL and reports count
    const execRes = await d1.exec(`DELETE FROM otp_challenges WHERE id = 'C2'; SELECT 1;`);
    expect(execRes.count).toBe(2);

    // withSession() works and exposes null bookmark
    const session = d1.withSession();
    expect(session.getBookmark()).toBeNull();
    expect(await session.prepare('SELECT 1 AS ok').first('ok')).toBe(1);

    // Empty batch returns []
    expect(await d1.batch([])).toEqual([]);
  });

  it('runs Drizzle ORM repos cleanly including unique/FK violations and UPDATE ... RETURNING', async () => {
    const ns = createD1BackedStoreNamespace(env.DB);
    const db = createDb(createDurableD1(ns));

    const created = await users.create(db, {
      email: TONY,
      name: 'Tony',
      role: 'admin',
      createdAt: START,
    });
    expect(created.email).toBe(TONY);
    expect((await users.findByEmail(db, TONY))?.id).toBe(created.id);

    // Unique constraint violation surfaces through Drizzle identically to D1
    let uniqueErr: unknown;
    try {
      await users.create(db, { email: TONY, role: 'admin', createdAt: START });
    } catch (err) {
      uniqueErr = err;
    }
    expect(isUniqueViolation(uniqueErr)).toBe(true);

    // Foreign key constraint violation surfaces through Drizzle identically to D1
    let fkErr: unknown;
    try {
      await createDurableD1(ns)
        .prepare(
          'INSERT INTO sessions (id_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('hash-1', 'nonexistent-user', START, START, START + MIN)
        .run();
    } catch (err) {
      fkErr = err;
    }
    expect(isForeignKeyViolation(fkErr)).toBe(true);

    // adminLinks.create + single-use adminLinks.consume (UPDATE ... RETURNING)
    await adminLinks.create(db, {
      id: '01ARYZ6S41TSV4RRFFQ69G5FAV',
      email: TONY,
      codeHash: 'abc123',
      createdAt: START,
      expiresAt: START + 15 * MIN,
    });
    expect(await adminLinks.consume(db, 'abc123', START + MIN)).toBe(TONY);
    expect(await adminLinks.consume(db, 'abc123', START + MIN)).toBeNull();

    // recordAudit persists cleanly
    await recordAudit(db, {
      actorType: 'system',
      actorId: null,
      action: 'admin.link.mint',
      targetType: 'admin_link',
      targetId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
      metadata: { ttlMinutes: 15 },
      at: START,
    });
    const audit = await createDurableD1(ns)
      .prepare(`SELECT action, actor_type FROM audit_log WHERE target_id = ?`)
      .bind('01ARYZ6S41TSV4RRFFQ69G5FAV')
      .first<{ action: string; actor_type: string }>();
    expect(audit).toEqual({ action: 'admin.link.mint', actor_type: 'system' });
  });
});

// ------------------------------------------------------------------ Durable Storage adapter

describe('createDurableStorage adapter (chunked objects, byte ranges, multipart)', () => {
  it('puts, heads, gets, lists, and deletes small and multi-chunk (>512 KiB) objects', async () => {
    const ns = createD1BackedStoreNamespace(env.DB);
    const storage = createDurableStorage(ns);

    await storage.put('docs/hello.txt', 'hello world', { contentType: 'text/plain' });
    const head = await storage.head('docs/hello.txt');
    expect(head).toMatchObject({ size: 11, contentType: 'text/plain' });
    expect(head?.etag).toMatch(/^[a-f0-9]{64}$/);

    const got = await storage.get('docs/hello.txt');
    expect(got).toMatchObject({ size: 11, contentType: 'text/plain' });
    expect(got?.range).toBeUndefined();
    expect(await drainText(got!.body)).toBe('hello world');

    // Byte ranges on small objects
    const mid = await storage.get('docs/hello.txt', { range: { offset: 6, length: 5 } });
    expect(mid?.range).toEqual({ offset: 6, length: 5 });
    expect(await drainText(mid!.body)).toBe('world');

    const suffix = await storage.get('docs/hello.txt', { range: { suffix: 3 } });
    expect(suffix?.range).toEqual({ offset: 8, length: 3 });
    expect(await drainText(suffix!.body)).toBe('rld');

    // Multi-chunk (> 512 KiB) object staged across 3 chunks + cross-chunk range read
    const bigSize = CHUNK_SIZE * 2 + 1234;
    const big = new Uint8Array(bigSize);
    for (let i = 0; i < big.length; i += 1) big[i] = i % 251;
    await storage.put('big/blob.bin', big, { contentType: 'application/octet-stream' });

    const bigGot = await storage.get('big/blob.bin');
    expect(bigGot?.size).toBe(bigSize);
    const readBack = await drainBytes(bigGot!.body);
    expect(readBack.byteLength).toBe(bigSize);
    expect(readBack[0]).toBe(big[0]);
    expect(readBack[CHUNK_SIZE]).toBe(big[CHUNK_SIZE]);
    expect(readBack[bigSize - 1]).toBe(big[bigSize - 1]);

    // Cross-chunk range read spanning chunk 0 -> chunk 2
    const spanOffset = CHUNK_SIZE - 10;
    const spanLen = CHUNK_SIZE + 25;
    const spanned = await storage.get('big/blob.bin', {
      range: { offset: spanOffset, length: spanLen },
    });
    expect(spanned?.size).toBe(bigSize);
    expect(spanned?.range).toEqual({ offset: spanOffset, length: spanLen });
    const spanBytes = await drainBytes(spanned!.body);
    expect(spanBytes).toEqual(big.subarray(spanOffset, spanOffset + spanLen));

    // Stream size enforcement on put()
    await expect(
      storage.put('bad/short.bin', streamOf('abc'), { contentType: 'text/plain', size: 10 }),
    ).rejects.toThrow(/did not match/);
    await expect(
      storage.put('bad/long.bin', streamOf('abcdef'), { contentType: 'text/plain', size: 3 }),
    ).rejects.toThrow(/exceeded/);

    // list() ordering & deletePrefix()
    await storage.put('p/b', 'bb', { contentType: 'text/plain' });
    await storage.put('p/a', 'a', { contentType: 'text/plain' });
    await storage.put('q/c', 'c', { contentType: 'text/plain' });
    expect(await storage.list('p/')).toEqual([
      { key: 'p/a', size: 1 },
      { key: 'p/b', size: 2 },
    ]);
    await storage.deletePrefix('p/');
    expect(await storage.list('p/')).toEqual([]);
    expect(await storage.head('q/c')).not.toBeNull();

    // Missing keys
    await storage.delete('does-not-exist');
    expect(await storage.head('does-not-exist')).toBeNull();
    expect(await storage.get('does-not-exist')).toBeNull();
  });

  it('supports multipart create, out-of-order uploadPart (including >512 KiB), replace, complete, and abort', async () => {
    const ns = createD1BackedStoreNamespace(env.DB);
    const storage = createDurableStorage(ns);

    const id = await storage.createMultipart('mp/video.bin', 'video/mp4');
    const p2 = await storage.uploadPart('mp/video.bin', id, 2, enc.encode('TAIL'));
    const bigPart = new Uint8Array(CHUNK_SIZE + 50).fill(65); // 'A'
    // First send part 1 with 'B', then overwrite part 1 with 'A'
    await storage.uploadPart('mp/video.bin', id, 1, new Uint8Array(10).fill(66));
    const p1 = await storage.uploadPart('mp/video.bin', id, 1, streamOf(bigPart), {
      size: bigPart.byteLength,
    });

    await storage.completeMultipart('mp/video.bin', id, [
      { partNumber: 1, etag: p1.etag },
      { partNumber: 2, etag: p2.etag },
    ]);

    const assembled = await storage.get('mp/video.bin');
    expect(assembled).toMatchObject({ size: bigPart.byteLength + 4, contentType: 'video/mp4' });
    const text = await drainText(assembled!.body);
    expect(text.slice(0, 4)).toBe('AAAA');
    expect(text.slice(-6)).toBe('AATAIL');

    // Abort discards the upload and blocks subsequent completeMultipart
    const aborted = await storage.createMultipart('mp/aborted.bin', 'application/octet-stream');
    const ap = await storage.uploadPart('mp/aborted.bin', aborted, 1, enc.encode('x'));
    await storage.abortMultipart('mp/aborted.bin', aborted);
    await expect(
      storage.completeMultipart('mp/aborted.bin', aborted, [{ partNumber: 1, etag: ap.etag }]),
    ).rejects.toThrow();
    expect(await storage.head('mp/aborted.bin')).toBeNull();
  });
});

// ------------------------------------------------------------------ POST /internal/admin-signin-link

describe('POST /internal/admin-signin-link (private-only authenticated minting)', () => {
  it('is NOT mounted (returns 404) when PRIVATE_ONLY is false or unset', async () => {
    const app = testApp();
    const res = await app.request(`${ORIGIN}/internal/admin-signin-link`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.MEDIA_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'admin@mantu.com' }),
    });
    expect(res.status).toBe(404);
  });

  it('rejects missing or wrong Bearer token with 401 and Cache-Control: no-store', async () => {
    const app = testApp({ config: testConfig(PRIVATE_LOCKDOWN_VARS) });

    for (const header of [
      undefined,
      '',
      'Basic dXNlcjpwYXNz',
      'Bearer wrong-secret-value-0123456789abcdef',
      `Bearer ${env.MEDIA_SECRET}x`,
    ]) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (header !== undefined) headers.Authorization = header;
      const res = await app.request(`${ORIGIN}/internal/admin-signin-link`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: TONY }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('enforces isAdminEmail && isAllowedAddress and rejects non-admin, outsider, and disabled accounts with 403', async () => {
    const time = { now: START };
    const clock = { now: () => time.now };
    const app = testApp({ clock, config: testConfig(PRIVATE_LOCKDOWN_VARS) });

    const mint = (email: string) =>
      app.request(`${ORIGIN}/internal/admin-signin-link`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.MEDIA_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email }),
      });

    // Outsider not in ALLOWED_EMAILS (even though mantu.com is in allowed_domains)
    expect((await mint('stranger@gmail.com')).status).toBe(403);
    expect((await mint('employee@mantu.com')).status).toBe(403);
    // Allowlisted regular member (NOT in ADMIN_EMAILS)
    expect((await mint(MEMBER)).status).toBe(403);

    // Disabled admin account is also refused
    const disabledAdmin = await users.create(createDb(env.DB), {
      email: VINCENT,
      role: 'admin',
      createdAt: START,
    });
    await env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?')
      .bind(START, disabledAdmin.id)
      .run();
    expect((await mint(VINCENT)).status).toBe(403);

    // Zero links and zero audit rows created from refused requests
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM otp_challenges').first<number>('n'),
    ).toBe(0);
    expect(
      await env.DB.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'admin.link.mint'`).first<number>('n'),
    ).toBe(0);
  });

  it('mints single-use sign-in link, clamps ttlMinutes to 1..1440, audits admin.link.mint, and redeems into an admin session', async () => {
    const time = { now: START };
    const clock = { now: () => time.now };
    const config = testConfig(PRIVATE_LOCKDOWN_VARS);
    const app = testApp({ clock, config });

    const mint = (body: Record<string, unknown>) =>
      app.request(`${ORIGIN}/internal/admin-signin-link`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.MEDIA_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

    // Invalid email -> 400
    expect((await mint({ email: 'not-an-email' })).status).toBe(400);

    // Default TTL = 15 minutes
    const defaultRes = await mint({ email: `  ${TONY.toUpperCase()}  ` });
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('cache-control')).toBe('no-store');
    const defaultBody = (await defaultRes.json()) as { url: string; expiresAt: number };
    expect(defaultBody.expiresAt).toBe(START + 15 * MIN);
    expect(defaultBody.url.startsWith(`${config.appOrigin}/sign-in/link/`)).toBe(true);
    const token = defaultBody.url.slice(`${config.appOrigin}/sign-in/link/`.length);
    expect(BASE64URL_256BIT.test(token)).toBe(true);

    // Clamp low (< 1 -> 1 minute) and high (> 1440 -> 1440 minutes)
    const lowRes = await mint({ email: VINCENT, ttlMinutes: 0 });
    expect(lowRes.status).toBe(200);
    expect(((await lowRes.json()) as { expiresAt: number }).expiresAt).toBe(START + 1 * MIN);

    const highRes = await mint({ email: VINCENT, ttlMinutes: 99999 });
    expect(highRes.status).toBe(200);
    expect(((await highRes.json()) as { expiresAt: number }).expiresAt).toBe(START + 1440 * MIN);

    // Audit rows written with action='admin.link.mint' and zero PII / secrets
    const audits = await env.DB.prepare(
      `SELECT actor_type, action, target_type, metadata FROM audit_log WHERE action = 'admin.link.mint' ORDER BY rowid`,
    ).all<{ actor_type: string; action: string; target_type: string; metadata: string }>();
    expect(audits.results).toHaveLength(3);
    expect(audits.results[0]).toMatchObject({
      actor_type: 'system',
      action: 'admin.link.mint',
      target_type: 'admin_link',
    });
    expect(audits.results[0]?.metadata).not.toContain(TONY);
    expect(audits.results[0]?.metadata).not.toContain(token);

    // Redeem minted token via POST /api/auth/link/:token -> creates admin with all 21 sections
    const redeemRes = await app.request(`${ORIGIN}/api/auth/link/${token}`, {
      method: 'POST',
      headers: csrfHeaders,
    });
    expect(redeemRes.status).toBe(200);
    const cookie = redeemRes.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();
    const redeemBody = (await redeemRes.json()) as {
      user: { email: string; role: string; sections: string[] };
    };
    expect(redeemBody.user.email).toBe(TONY);
    expect(redeemBody.user.role).toBe('admin');
    expect(redeemBody.user.sections).toEqual(expect.arrayContaining([...SECTIONS]));

    // Single-use: second redemption fails
    const replay = await app.request(`${ORIGIN}/api/auth/link/${token}`, {
      method: 'POST',
      headers: csrfHeaders,
    });
    expect(replay.status).toBe(400);

    // Resulting session works on /api/me
    const me = await app.request(`${ORIGIN}/api/me`, { headers: { Cookie: cookie! } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe(TONY);
  });
});

// ------------------------------------------------------------------ Worker wiring with ElephantStore

describe('worker.ts ElephantStore wiring (zero D1 / R2 / Vectorize / Workflow)', () => {
  it('exports ElephantStore from worker.ts', () => {
    expect(ExportedElephantStore).toBe(ElephantStore);
  });

  it('boots cleanly in production PRIVATE_ONLY mode using only ELEPHANT_STORE, ASSETS, and AI', async () => {
    const ns = createD1BackedStoreNamespace(env.DB);
    const elephantEnv: ElephantEnv = {
      ...env,
      DB: undefined,
      BUCKET: undefined,
      PROCESS_VIDEO: undefined,
      ELEPHANT_STORE: ns,
      ENVIRONMENT: 'production',
      APP_ORIGIN: 'https://elephant.tony-walteur.workers.dev',
      PRIVATE_ONLY: 'true',
      AUTH_PROVIDER: 'otp',
      MAILER: 'disabled',
      MEDIA_PROVIDER: 'fake',
      AI_PROVIDER: 'workers-ai',
      AI: {} as Ai,
      BOOTSTRAP_ADMIN_EMAIL: TONY,
      ALLOWED_EMAILS: `${TONY},${VINCENT}`,
      ADMIN_EMAILS: `${TONY},${VINCENT}`,
    };
    delete elephantEnv.VECTORS;

    const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
    const req = (path: string, init?: RequestInit<IncomingRequestCfProperties>) =>
      worker.fetch(
        new IncomingRequest(`https://elephant.tony-walteur.workers.dev${path}`, init),
        elephantEnv,
        createExecutionContext(),
      );

    // Health passes through ElephantStore Durable D1
    const health = await req('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, db: 'ok' });

    // /api/public/meta stays open; /api/public/gtm/personalize fails closed (401)
    expect((await req('/api/public/meta')).status).toBe(200);
    expect((await req('/api/public/gtm/personalize?domain=acme.example')).status).toBe(401);

    // Mint + redeem admin sign-in link end-to-end through worker.fetch
    const mintRes = await req('/internal/admin-signin-link', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.MEDIA_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: TONY }),
    });
    expect(mintRes.status).toBe(200);
    const { url } = (await mintRes.json()) as { url: string };
    const token = url.split('/sign-in/link/')[1]!;
    expect(BASE64URL_256BIT.test(token)).toBe(true);

    const redeemRes = await req(`/api/auth/link/${token}`, {
      method: 'POST',
      headers: {
        Origin: 'https://elephant.tony-walteur.workers.dev',
        'X-Vision-Request': '1',
      },
    });
    expect(redeemRes.status).toBe(200);
    const cookie = redeemRes.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();

    const meRes = await req('/api/me', { headers: { Cookie: cookie! } });
    expect(meRes.status).toBe(200);
    expect(((await meRes.json()) as { user: { email: string; role: string } }).user).toMatchObject({
      email: TONY,
      role: 'admin',
    });
  });

  it('still requires VECTORS in public production (PRIVATE_ONLY unset)', () => {
    const publicProdEnv = {
      ...env,
      ENVIRONMENT: 'production',
      APP_ORIGIN: 'https://vision.tony-walteur.workers.dev',
      AI_PROVIDER: 'workers-ai',
      AI: {} as Ai,
      MAILER: 'disabled',
      MEDIA_PROVIDER: 'container',
      MEDIA: {} as NonNullable<typeof env.MEDIA>,
    };
    delete publicProdEnv.VECTORS;
    const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
    expect(() =>
      worker.fetch(
        new IncomingRequest('https://vision.tony-walteur.workers.dev/api/health'),
        publicProdEnv,
        createExecutionContext(),
      ),
    ).toThrow(/VECTORS/);
  });
});
