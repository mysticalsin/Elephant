import {
  newId,
  sha256Hex,
  sha256HexBytes,
  type ByteRange,
  type Storage,
  type StorageBody,
  type StoredObject,
  type StoredObjectInfo,
} from '@vision/core';
import { MIGRATIONS_BUNDLE } from '@vision/db';
import { DurableObject } from 'cloudflare:workers';

/** Default singleton Durable Object name for Elephant's SQLite database + object store. */
export const DEFAULT_ELEPHANT_STORE_NAME = 'elephant-primary';

/**
 * Maximum byte size of a single chunk row stored in SQLite (`_elephant_object_chunks`).
 * Kept comfortably below Cloudflare Durable Objects' 2 MiB SQLite row limit and RPC frame overhead.
 */
const CHUNK_SIZE = 512 * 1024;

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

export type SqlParam = ArrayBuffer | string | number | null;

export interface DurableMeta extends Record<string, SqlParam | boolean> {
  duration: number;
  size_after: number;
  rows_read: number;
  rows_written: number;
  last_row_id: number;
  changed_db: boolean;
  changes: number;
}

export interface DurableQueryResult {
  results: Record<string, SqlParam>[];
  meta: DurableMeta;
}

export interface DurableRawResult {
  columnNames: string[];
  rows: SqlParam[][];
}

export interface DurableBatchStatement {
  sql: string;
  params: SqlParam[];
}

export interface DurableGetInit {
  info: StoredObjectInfo;
  range?: { offset: number; length: number };
  /** Present when the full requested payload fits inside a single chunk RPC. */
  inlineData?: ArrayBuffer;
  /** When `inlineData` is absent, chunks `[startChunk..endChunk]` cover the requested byte span. */
  startChunk?: number;
  endChunk?: number;
  firstChunkOffset?: number;
  byteLength?: number;
}

/**
 * Splits a SQLite migration or script into individual executable statements.
 *
 * Handles:
 * - `--` line comments (including Drizzle's `--> statement-breakpoint`)
 * - `/* ... *\/` block comments
 * - Single-quoted strings (`'...'` with `''`), double-quoted (`"..."`), backtick (`` `...` ``), and `[...]` identifiers
 * - `CREATE [TEMP|TEMPORARY] TRIGGER ... BEGIN ... END;` bodies containing internal semicolons and `CASE ... END`
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  const len = sql.length;
  let i = 0;
  let stmtStart = 0;
  let hasToken = false;
  let keywords: string[] = [];
  let triggerDepth = 0;
  let caseDepth = 0;

  const isTriggerStatement = () =>
    keywords[0] === 'CREATE' &&
    (keywords[1] === 'TRIGGER' ||
      ((keywords[1] === 'TEMP' || keywords[1] === 'TEMPORARY') && keywords[2] === 'TRIGGER'));

  while (i < len) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      i += 1;
      continue;
    }

    // Line comment: `-- ... \n` (also skips Drizzle `--> statement-breakpoint`)
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') i += 1;
      continue;
    }

    // Block comment: `/* ... */`
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i = Math.min(i + 2, len);
      continue;
    }

    // Mark start of real SQL token so leading comments/whitespace are stripped cleanly
    if (!hasToken) {
      stmtStart = i;
      hasToken = true;
    }

    // Quoted strings and identifiers
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < len) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '[') {
      i += 1;
      while (i < len && sql[i] !== ']') i += 1;
      if (i < len) i += 1;
      continue;
    }

    // Statement terminator (only outside trigger BEGIN ... END blocks)
    if (ch === ';' && triggerDepth === 0) {
      const stmt = sql.slice(stmtStart, i).trim();
      if (stmt.length > 0) statements.push(stmt);
      hasToken = false;
      keywords = [];
      caseDepth = 0;
      i += 1;
      continue;
    }

    // SQL keyword / identifier
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(sql[i]!)) i += 1;
      const upper = sql.slice(start, i).toUpperCase();
      if (keywords.length < 3) keywords.push(upper);
      if (isTriggerStatement()) {
        if (upper === 'BEGIN') {
          triggerDepth += 1;
        } else if (triggerDepth > 0 && upper === 'CASE') {
          caseDepth += 1;
        } else if (triggerDepth > 0 && upper === 'END') {
          if (caseDepth > 0) caseDepth -= 1;
          else triggerDepth -= 1;
        }
      }
      continue;
    }

    i += 1;
  }

  if (hasToken) {
    const tail = sql.slice(stmtStart).trim();
    if (tail.length > 0) statements.push(tail);
  }

  return statements;
}

function stripLeadingComments(sql: string): string {
  const len = sql.length;
  let i = 0;
  while (i < len) {
    const ch = sql[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      i += 1;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i = Math.min(i + 2, len);
      continue;
    }
    break;
  }
  return sql.slice(i);
}

function isDmlStatement(sql: string): boolean {
  return /^(INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i.test(stripLeadingComments(sql));
}

function isForeignKeysPragma(sql: string): boolean {
  return /^PRAGMA\s+foreign_keys\s*=/i.test(stripLeadingComments(sql));
}

function disablesForeignKeys(sql: string): boolean {
  return /^PRAGMA\s+foreign_keys\s*=\s*(OFF|0)\b/i.test(stripLeadingComments(sql));
}

function normalizeSqlParam(value: unknown): SqlParam {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
  }
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    const copy = new Uint8Array(value.byteLength);
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return copy.buffer;
  }
  if (value instanceof Date) return value.toISOString();
  throw new TypeError(`Unsupported SQL parameter type: ${typeof value}`);
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function prefixUpperBound(prefix: string): string | null {
  if (prefix.length === 0) return null;
  const last = prefix.charCodeAt(prefix.length - 1);
  if (last === 0xffff) return null;
  return prefix.slice(0, -1) + String.fromCharCode(last + 1);
}

function resolveByteRange(
  size: number,
  range: ByteRange,
): { offset: number; length: number } {
  if ('suffix' in range) {
    const length = Math.min(Math.max(0, Math.floor(range.suffix)), size);
    return { offset: size - length, length };
  }
  const offset = Math.min(Math.max(0, Math.floor(range.offset)), size);
  const available = size - offset;
  const length =
    range.length !== undefined
      ? Math.min(Math.max(0, Math.floor(range.length)), available)
      : available;
  return { offset, length };
}

/**
 * Single-instance SQLite Durable Object hosting both Elephant's relational database (auto-migrated
 * from `MIGRATIONS_BUNDLE`) and its chunked object store (replacing D1 and R2 without requiring
 * Cloudflare D1 or R2 API token permissions).
 */
export class ElephantStore extends DurableObject<object> {
  private readonly sql: SqlStorage;
  private initialized = false;

  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.ensureReady();
  }

  private ensureReady(): void {
    if (this.initialized) return;

    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_migrations (
      tag TEXT PRIMARY KEY NOT NULL,
      idx INTEGER NOT NULL,
      applied_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_objects (
      key TEXT PRIMARY KEY NOT NULL,
      content_type TEXT NOT NULL,
      etag TEXT NOT NULL,
      size INTEGER NOT NULL,
      chunk_count INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_object_chunks (
      key TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (key, chunk_index),
      FOREIGN KEY (key) REFERENCES _elephant_objects(key) ON DELETE CASCADE
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_multipart (
      upload_id TEXT PRIMARY KEY NOT NULL,
      key TEXT NOT NULL,
      content_type TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_multipart_parts (
      upload_id TEXT NOT NULL,
      part_number INTEGER NOT NULL,
      etag TEXT NOT NULL,
      size INTEGER NOT NULL,
      chunk_count INTEGER NOT NULL,
      PRIMARY KEY (upload_id, part_number),
      FOREIGN KEY (upload_id) REFERENCES _elephant_multipart(upload_id) ON DELETE CASCADE
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_multipart_part_chunks (
      upload_id TEXT NOT NULL,
      part_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (upload_id, part_number, chunk_index),
      FOREIGN KEY (upload_id, part_number)
        REFERENCES _elephant_multipart_parts(upload_id, part_number) ON DELETE CASCADE
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS _elephant_staging_chunks (
      stage_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (stage_id, chunk_index)
    )`);

    const applied = new Set(
      this.sql
        .exec<{ tag: string }>('SELECT tag FROM _elephant_migrations')
        .toArray()
        .map((row) => row.tag),
    );

    const pending = MIGRATIONS_BUNDLE.filter((migration) => !applied.has(migration.tag));
    if (pending.length > 0) {
      for (const migration of pending) {
        const statements = splitSqlStatements(migration.sql);
        const needsFkOff = statements.some(
          (stmt) => disablesForeignKeys(stmt) || /\bDROP\s+TABLE\b/i.test(stmt),
        );
        const transactionalStatements = statements.filter((stmt) => !isForeignKeysPragma(stmt));

        if (needsFkOff) {
          this.sql.exec('PRAGMA foreign_keys = OFF');
        } else {
          this.sql.exec('PRAGMA foreign_keys = ON');
        }
        try {
          this.ctx.storage.transactionSync(() => {
            for (const stmt of transactionalStatements) {
              this.sql.exec(stmt).toArray();
            }
            this.sql
              .exec(
                'INSERT INTO _elephant_migrations (tag, idx, applied_at) VALUES (?, ?, ?)',
                migration.tag,
                migration.idx,
                Date.now(),
              )
              .toArray();
          });
        } finally {
          this.sql.exec('PRAGMA foreign_keys = ON');
        }
      }
    }

    this.sql.exec('PRAGMA foreign_keys = ON');
    this.initialized = true;
  }

  private executeQuery(sql: string, params: SqlParam[]): DurableQueryResult {
    const start = Date.now();
    const cursor = this.sql.exec<Record<string, SqlParam>>(sql, ...params);
    const results = cursor.toArray();
    const rowsRead = cursor.rowsRead;
    const rowsWritten = cursor.rowsWritten;
    const changedDb = rowsWritten > 0;
    let changes = 0;
    let lastRowId = 0;
    if (changedDb && isDmlStatement(sql)) {
      const info = this.sql
        .exec<{ c: number; id: number }>('SELECT changes() AS c, last_insert_rowid() AS id')
        .one();
      changes = info.c;
      lastRowId = info.id;
    }
    return {
      results,
      meta: {
        duration: Date.now() - start,
        size_after: this.sql.databaseSize,
        rows_read: rowsRead,
        rows_written: rowsWritten,
        last_row_id: lastRowId,
        changed_db: changedDb,
        changes,
      },
    };
  }

  // ------------------------------------------------------------------ D1 RPC

  dbQuery(sql: string, params: SqlParam[]): DurableQueryResult {
    this.ensureReady();
    return this.executeQuery(sql, params);
  }

  dbRaw(sql: string, params: SqlParam[], includeColumnNames: boolean): DurableRawResult {
    this.ensureReady();
    const cursor = this.sql.exec<Record<string, SqlParam>>(sql, ...params);
    const columnNames = includeColumnNames ? [...cursor.columnNames] : [];
    const rows: SqlParam[][] = [];
    for (const row of cursor.raw<SqlParam[]>()) {
      rows.push([...row]);
    }
    return { columnNames, rows };
  }

  dbBatch(statements: DurableBatchStatement[]): DurableQueryResult[] {
    this.ensureReady();
    if (statements.length === 0) return [];
    return this.ctx.storage.transactionSync(() =>
      statements.map((stmt) => this.executeQuery(stmt.sql, stmt.params)),
    );
  }

  dbExec(sql: string): D1ExecResult {
    this.ensureReady();
    const start = Date.now();
    const statements = splitSqlStatements(sql);
    for (const stmt of statements) {
      this.sql.exec(stmt).toArray();
    }
    return { count: statements.length, duration: Date.now() - start };
  }

  // ------------------------------------------------------------- Storage RPC

  storagePutInline(key: string, contentType: string, etag: string, data: ArrayBuffer): void {
    this.ensureReady();
    const bytes = new Uint8Array(data);
    const size = bytes.byteLength;
    const chunkCount = size === 0 ? 0 : Math.ceil(size / CHUNK_SIZE);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM _elephant_objects WHERE key = ?', key).toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_objects (key, content_type, etag, size, chunk_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          key,
          contentType,
          etag,
          size,
          chunkCount,
          Date.now(),
        )
        .toArray();
      for (let idx = 0; idx < chunkCount; idx += 1) {
        const start = idx * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, size);
        const chunk = toExactArrayBuffer(bytes.subarray(start, end));
        this.sql
          .exec(
            'INSERT INTO _elephant_object_chunks (key, chunk_index, data) VALUES (?, ?, ?)',
            key,
            idx,
            chunk,
          )
          .toArray();
      }
    });
  }

  storageStageChunk(stageId: string, chunkIndex: number, data: ArrayBuffer): void {
    this.ensureReady();
    this.sql
      .exec(
        'INSERT OR REPLACE INTO _elephant_staging_chunks (stage_id, chunk_index, data) VALUES (?, ?, ?)',
        stageId,
        chunkIndex,
        data,
      )
      .toArray();
  }

  storageAbortStaged(stageId: string): void {
    this.ensureReady();
    this.sql.exec('DELETE FROM _elephant_staging_chunks WHERE stage_id = ?', stageId).toArray();
  }

  storageCommitStagedObject(
    stageId: string,
    key: string,
    contentType: string,
    etag: string,
    size: number,
    chunkCount: number,
  ): void {
    this.ensureReady();
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM _elephant_objects WHERE key = ?', key).toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_objects (key, content_type, etag, size, chunk_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          key,
          contentType,
          etag,
          size,
          chunkCount,
          Date.now(),
        )
        .toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_object_chunks (key, chunk_index, data) SELECT ?, chunk_index, data FROM _elephant_staging_chunks WHERE stage_id = ? ORDER BY chunk_index ASC',
          key,
          stageId,
        )
        .toArray();
      this.sql.exec('DELETE FROM _elephant_staging_chunks WHERE stage_id = ?', stageId).toArray();
    });
  }

  storageHead(key: string): StoredObjectInfo | null {
    this.ensureReady();
    const rows = this.sql
      .exec<{ content_type: string; etag: string; size: number }>(
        'SELECT content_type, etag, size FROM _elephant_objects WHERE key = ?',
        key,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;
    return {
      size: row.size,
      contentType: row.content_type || DEFAULT_CONTENT_TYPE,
      etag: row.etag,
    };
  }

  storageGetInit(key: string, range?: ByteRange): DurableGetInit | null {
    this.ensureReady();
    const rows = this.sql
      .exec<{ content_type: string; etag: string; size: number; chunk_count: number }>(
        'SELECT content_type, etag, size, chunk_count FROM _elephant_objects WHERE key = ?',
        key,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;

    const info: StoredObjectInfo = {
      size: row.size,
      contentType: row.content_type || DEFAULT_CONTENT_TYPE,
      etag: row.etag,
    };

    const resolved = range ? resolveByteRange(row.size, range) : undefined;
    const offset = resolved ? resolved.offset : 0;
    const length = resolved ? resolved.length : row.size;

    if (length === 0) {
      return {
        info,
        ...(resolved ? { range: resolved } : {}),
        inlineData: new ArrayBuffer(0),
      };
    }

    const startChunk = Math.floor(offset / CHUNK_SIZE);
    const endChunk = Math.floor((offset + length - 1) / CHUNK_SIZE);
    const firstChunkOffset = offset - startChunk * CHUNK_SIZE;

    // Single-chunk fast path: return the bytes inline in the same RPC.
    if (startChunk === endChunk) {
      const chunkRows = this.sql
        .exec<{ data: ArrayBuffer }>(
          'SELECT data FROM _elephant_object_chunks WHERE key = ? AND chunk_index = ?',
          key,
          startChunk,
        )
        .toArray();
      const raw = chunkRows[0]?.data;
      if (!raw) throw new Error(`Corrupt object chunk ${startChunk} for key ${key}`);
      const slice = new Uint8Array(raw).subarray(firstChunkOffset, firstChunkOffset + length);
      return {
        info,
        ...(resolved ? { range: resolved } : {}),
        inlineData: toExactArrayBuffer(slice),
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
  }

  storageGetChunk(key: string, chunkIndex: number): ArrayBuffer | null {
    this.ensureReady();
    const rows = this.sql
      .exec<{ data: ArrayBuffer }>(
        'SELECT data FROM _elephant_object_chunks WHERE key = ? AND chunk_index = ?',
        key,
        chunkIndex,
      )
      .toArray();
    return rows[0]?.data ?? null;
  }

  storageDelete(key: string): void {
    this.ensureReady();
    this.sql.exec('DELETE FROM _elephant_objects WHERE key = ?', key).toArray();
  }

  storageDeletePrefix(prefix: string): void {
    this.ensureReady();
    if (prefix.length === 0) {
      this.sql.exec('DELETE FROM _elephant_objects').toArray();
      return;
    }
    const upper = prefixUpperBound(prefix);
    if (upper !== null) {
      this.sql
        .exec('DELETE FROM _elephant_objects WHERE key >= ? AND key < ?', prefix, upper)
        .toArray();
    } else {
      this.sql
        .exec('DELETE FROM _elephant_objects WHERE substr(key, 1, ?) = ?', prefix.length, prefix)
        .toArray();
    }
  }

  storageList(prefix: string): { key: string; size: number }[] {
    this.ensureReady();
    if (prefix.length === 0) {
      return this.sql
        .exec<{ key: string; size: number }>(
          'SELECT key, size FROM _elephant_objects ORDER BY key ASC',
        )
        .toArray();
    }
    const upper = prefixUpperBound(prefix);
    if (upper !== null) {
      return this.sql
        .exec<{ key: string; size: number }>(
          'SELECT key, size FROM _elephant_objects WHERE key >= ? AND key < ? ORDER BY key ASC',
          prefix,
          upper,
        )
        .toArray();
    }
    return this.sql
      .exec<{ key: string; size: number }>(
        'SELECT key, size FROM _elephant_objects WHERE substr(key, 1, ?) = ? ORDER BY key ASC',
        prefix.length,
        prefix,
      )
      .toArray();
  }

  storageCreateMultipart(key: string, contentType: string): string {
    this.ensureReady();
    const uploadId = newId();
    this.sql
      .exec(
        'INSERT INTO _elephant_multipart (upload_id, key, content_type, created_at) VALUES (?, ?, ?, ?)',
        uploadId,
        key,
        contentType || DEFAULT_CONTENT_TYPE,
        Date.now(),
      )
      .toArray();
    return uploadId;
  }

  storageUploadPartInline(
    key: string,
    uploadId: string,
    partNumber: number,
    etag: string,
    data: ArrayBuffer,
  ): void {
    this.ensureReady();
    const bytes = new Uint8Array(data);
    const size = bytes.byteLength;
    const chunkCount = size === 0 ? 0 : Math.ceil(size / CHUNK_SIZE);
    this.ctx.storage.transactionSync(() => {
      this.assertMultipartExists(key, uploadId);
      this.sql
        .exec(
          'DELETE FROM _elephant_multipart_parts WHERE upload_id = ? AND part_number = ?',
          uploadId,
          partNumber,
        )
        .toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_multipart_parts (upload_id, part_number, etag, size, chunk_count) VALUES (?, ?, ?, ?, ?)',
          uploadId,
          partNumber,
          etag,
          size,
          chunkCount,
        )
        .toArray();
      for (let idx = 0; idx < chunkCount; idx += 1) {
        const start = idx * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, size);
        const chunk = toExactArrayBuffer(bytes.subarray(start, end));
        this.sql
          .exec(
            'INSERT INTO _elephant_multipart_part_chunks (upload_id, part_number, chunk_index, data) VALUES (?, ?, ?, ?)',
            uploadId,
            partNumber,
            idx,
            chunk,
          )
          .toArray();
      }
    });
  }

  storageCommitStagedPart(
    stageId: string,
    key: string,
    uploadId: string,
    partNumber: number,
    etag: string,
    size: number,
    chunkCount: number,
  ): void {
    this.ensureReady();
    this.ctx.storage.transactionSync(() => {
      this.assertMultipartExists(key, uploadId);
      this.sql
        .exec(
          'DELETE FROM _elephant_multipart_parts WHERE upload_id = ? AND part_number = ?',
          uploadId,
          partNumber,
        )
        .toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_multipart_parts (upload_id, part_number, etag, size, chunk_count) VALUES (?, ?, ?, ?, ?)',
          uploadId,
          partNumber,
          etag,
          size,
          chunkCount,
        )
        .toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_multipart_part_chunks (upload_id, part_number, chunk_index, data) SELECT ?, ?, chunk_index, data FROM _elephant_staging_chunks WHERE stage_id = ? ORDER BY chunk_index ASC',
          uploadId,
          partNumber,
          stageId,
        )
        .toArray();
      this.sql.exec('DELETE FROM _elephant_staging_chunks WHERE stage_id = ?', stageId).toArray();
    });
  }

  storageCompleteMultipart(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
    finalEtag: string,
  ): void {
    this.ensureReady();
    this.ctx.storage.transactionSync(() => {
      const uploadRows = this.sql
        .exec<{ content_type: string }>(
          'SELECT content_type FROM _elephant_multipart WHERE upload_id = ? AND key = ?',
          uploadId,
          key,
        )
        .toArray();
      const upload = uploadRows[0];
      if (!upload) {
        throw new Error(`Multipart upload ${uploadId} does not exist for key ${key}`);
      }

      const orderedParts = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      let totalSize = 0;
      for (const reqPart of orderedParts) {
        const stored = this.sql
          .exec<{ etag: string; size: number }>(
            'SELECT etag, size FROM _elephant_multipart_parts WHERE upload_id = ? AND part_number = ?',
            uploadId,
            reqPart.partNumber,
          )
          .toArray()[0];
        if (!stored || stored.etag !== reqPart.etag) {
          throw new Error(`Invalid or missing multipart part ${reqPart.partNumber}`);
        }
        totalSize += stored.size;
      }

      const finalChunkCount = totalSize === 0 ? 0 : Math.ceil(totalSize / CHUNK_SIZE);
      this.sql.exec('DELETE FROM _elephant_objects WHERE key = ?', key).toArray();
      this.sql
        .exec(
          'INSERT INTO _elephant_objects (key, content_type, etag, size, chunk_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          key,
          upload.content_type,
          finalEtag,
          totalSize,
          finalChunkCount,
          Date.now(),
        )
        .toArray();

      // Re-pack all part chunks into uniform CHUNK_SIZE object chunks so byte-range reads are O(1).
      let outChunkIndex = 0;
      let pending = new Uint8Array(CHUNK_SIZE);
      let pendingLen = 0;

      const flushFullChunk = () => {
        const buf = toExactArrayBuffer(pending.subarray(0, pendingLen));
        this.sql
          .exec(
            'INSERT INTO _elephant_object_chunks (key, chunk_index, data) VALUES (?, ?, ?)',
            key,
            outChunkIndex,
            buf,
          )
          .toArray();
        outChunkIndex += 1;
        pending = new Uint8Array(CHUNK_SIZE);
        pendingLen = 0;
      };

      for (const reqPart of orderedParts) {
        const partChunks = this.sql
          .exec<{ data: ArrayBuffer }>(
            'SELECT data FROM _elephant_multipart_part_chunks WHERE upload_id = ? AND part_number = ? ORDER BY chunk_index ASC',
            uploadId,
            reqPart.partNumber,
          )
          .toArray();
        for (const chunkRow of partChunks) {
          const src = new Uint8Array(chunkRow.data);
          let srcOffset = 0;
          while (srcOffset < src.byteLength) {
            const take = Math.min(CHUNK_SIZE - pendingLen, src.byteLength - srcOffset);
            pending.set(src.subarray(srcOffset, srcOffset + take), pendingLen);
            pendingLen += take;
            srcOffset += take;
            if (pendingLen === CHUNK_SIZE) {
              flushFullChunk();
            }
          }
        }
      }

      if (pendingLen > 0) {
        flushFullChunk();
      }

      this.sql
        .exec('DELETE FROM _elephant_multipart WHERE upload_id = ? AND key = ?', uploadId, key)
        .toArray();
    });
  }

  storageAbortMultipart(key: string, uploadId: string): void {
    this.ensureReady();
    this.sql
      .exec('DELETE FROM _elephant_multipart WHERE upload_id = ? AND key = ?', uploadId, key)
      .toArray();
  }

  private assertMultipartExists(key: string, uploadId: string): void {
    const exists = this.sql
      .exec<{ upload_id: string }>(
        'SELECT upload_id FROM _elephant_multipart WHERE upload_id = ? AND key = ?',
        uploadId,
        key,
      )
      .toArray();
    if (exists.length === 0) {
      throw new Error(`Multipart upload ${uploadId} does not exist for key ${key}`);
    }
  }
}

// ------------------------------------------------------------------ D1 Adapter

type StubProvider = () => DurableObjectStub<ElephantStore>;

class DurableD1PreparedStatement implements D1PreparedStatement {
  readonly query: string;
  readonly params: SqlParam[];
  private readonly getStub: StubProvider;

  constructor(getStub: StubProvider, query: string, params: SqlParam[] = []) {
    this.getStub = getStub;
    this.query = query;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new DurableD1PreparedStatement(
      this.getStub,
      this.query,
      values.map((v) => normalizeSqlParam(v)),
    );
  }

  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T = unknown>(colName?: string): Promise<T | null> {
    const res = await this.getStub().dbQuery(this.query, this.params);
    const row = res.results[0];
    if (!row) return null;
    if (colName !== undefined) {
      if (!Object.prototype.hasOwnProperty.call(row, colName)) {
        throw new Error(`D1_COLUMN_NOTFOUND: Column not found: ${colName}`);
      }
      return (row[colName] as unknown as T) ?? null;
    }
    return row as unknown as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const res = await this.getStub().dbQuery(this.query, this.params);
    return {
      results: res.results as unknown as T[],
      success: true,
      meta: res.meta,
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const res = await this.getStub().dbQuery(this.query, this.params);
    return {
      results: res.results as unknown as T[],
      success: true,
      meta: res.meta,
    };
  }

  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: {
    columnNames?: boolean;
  }): Promise<[string[], ...T[]] | T[]> {
    const wantNames = options?.columnNames === true;
    const res = await this.getStub().dbRaw(this.query, this.params, wantNames);
    if (wantNames) {
      return [res.columnNames, ...(res.rows as unknown as T[])];
    }
    return res.rows as unknown as T[];
  }
}

class DurableD1Database implements D1Database {
  constructor(private readonly getStub: StubProvider) {}

  prepare(query: string): D1PreparedStatement {
    return new DurableD1PreparedStatement(this.getStub, query);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    if (statements.length === 0) return [];
    const payload: DurableBatchStatement[] = statements.map((stmt) => {
      if (!(stmt instanceof DurableD1PreparedStatement)) {
        throw new TypeError('D1 batch received a statement from a different database adapter');
      }
      return { sql: stmt.query, params: stmt.params };
    });
    const results = await this.getStub().dbBatch(payload);
    return results.map((res) => ({
      results: res.results as unknown as T[],
      success: true,
      meta: res.meta,
    }));
  }

  async exec(query: string): Promise<D1ExecResult> {
    return this.getStub().dbExec(query);
  }

  withSession(): D1DatabaseSession {
    return {
      prepare: (query: string) => this.prepare(query),
      batch: <T = unknown>(statements: D1PreparedStatement[]) => this.batch<T>(statements),
      getBookmark: () => null,
    };
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error('D1 dump() is not supported by ElephantStore');
  }
}

/**
 * Returns a `D1Database`-compatible adapter backed by `ElephantStore`'s SQLite Durable Object.
 * Fetches a fresh stub per operation so cached Hono apps never reuse I/O handles across requests.
 */
export function createDurableD1(
  namespace: DurableObjectNamespace<ElephantStore>,
  instanceName = DEFAULT_ELEPHANT_STORE_NAME,
): D1Database {
  const getStub: StubProvider = () => namespace.get(namespace.idFromName(instanceName));
  return new DurableD1Database(getStub);
}

// ------------------------------------------------------------- Storage Adapter

async function readStorageBody(body: StorageBody, expectedSize?: number): Promise<Uint8Array> {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (expectedSize !== undefined && total > expectedSize) {
          await reader.cancel('Stream exceeded declared size');
          throw new Error(`Stream exceeded declared size (${expectedSize} bytes)`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (expectedSize !== undefined && total !== expectedSize) {
    throw new Error(`Stream length (${total}) did not match declared size (${expectedSize})`);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

class DurableStorage implements Storage {
  constructor(private readonly getStub: StubProvider) {}

  async put(
    key: string,
    body: StorageBody,
    opts: { contentType: string; size?: number },
  ): Promise<void> {
    const bytes = await readStorageBody(body, opts.size);
    const etag = await sha256HexBytes(bytes);
    const contentType = opts.contentType || DEFAULT_CONTENT_TYPE;
    const stub = this.getStub();

    if (bytes.byteLength <= CHUNK_SIZE) {
      await stub.storagePutInline(key, contentType, etag, toExactArrayBuffer(bytes));
      return;
    }

    const stageId = newId();
    const chunkCount = Math.ceil(bytes.byteLength / CHUNK_SIZE);
    try {
      for (let idx = 0; idx < chunkCount; idx += 1) {
        const start = idx * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, bytes.byteLength);
        await stub.storageStageChunk(stageId, idx, toExactArrayBuffer(bytes.subarray(start, end)));
      }
      await stub.storageCommitStagedObject(
        stageId,
        key,
        contentType,
        etag,
        bytes.byteLength,
        chunkCount,
      );
    } catch (err) {
      await stub.storageAbortStaged(stageId).catch(() => undefined);
      throw err;
    }
  }

  async get(key: string, opts?: { range?: ByteRange }): Promise<StoredObject | null> {
    const init = await this.getStub().storageGetInit(key, opts?.range);
    if (!init) return null;

    if (init.inlineData !== undefined) {
      const data = new Uint8Array(init.inlineData);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (data.byteLength > 0) controller.enqueue(data);
          controller.close();
        },
      });
      return {
        ...init.info,
        body,
        ...(init.range ? { range: init.range } : {}),
      };
    }

    const startChunk = init.startChunk ?? 0;
    const endChunk = init.endChunk ?? startChunk;
    const firstChunkOffset = init.firstChunkOffset ?? 0;
    let remaining = init.byteLength ?? 0;
    let currentChunk = startChunk;
    const getStub = this.getStub;

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (remaining <= 0 || currentChunk > endChunk) {
          controller.close();
          return;
        }
        const raw = await getStub().storageGetChunk(key, currentChunk);
        if (!raw) {
          controller.error(new Error(`Missing object chunk ${currentChunk} for key ${key}`));
          return;
        }
        const bytes = new Uint8Array(raw);
        const sliceStart = currentChunk === startChunk ? firstChunkOffset : 0;
        const sliceLen = Math.min(remaining, bytes.byteLength - sliceStart);
        const out = bytes.subarray(sliceStart, sliceStart + sliceLen);
        remaining -= sliceLen;
        currentChunk += 1;
        if (out.byteLength > 0) controller.enqueue(out);
        if (remaining <= 0 || currentChunk > endChunk) {
          controller.close();
        }
      },
    });

    return {
      ...init.info,
      body,
      ...(init.range ? { range: init.range } : {}),
    };
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    return this.getStub().storageHead(key);
  }

  async delete(key: string): Promise<void> {
    await this.getStub().storageDelete(key);
  }

  async deletePrefix(prefix: string): Promise<void> {
    await this.getStub().storageDeletePrefix(prefix);
  }

  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    return this.getStub().storageList(prefix);
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    return this.getStub().storageCreateMultipart(key, contentType || DEFAULT_CONTENT_TYPE);
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream<Uint8Array> | Uint8Array,
    opts?: { size?: number },
  ): Promise<{ etag: string }> {
    const bytes = await readStorageBody(body, opts?.size);
    const etag = await sha256HexBytes(bytes);
    const stub = this.getStub();

    if (bytes.byteLength <= CHUNK_SIZE) {
      await stub.storageUploadPartInline(key, uploadId, partNumber, etag, toExactArrayBuffer(bytes));
      return { etag };
    }

    const stageId = newId();
    const chunkCount = Math.ceil(bytes.byteLength / CHUNK_SIZE);
    try {
      for (let idx = 0; idx < chunkCount; idx += 1) {
        const start = idx * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, bytes.byteLength);
        await stub.storageStageChunk(stageId, idx, toExactArrayBuffer(bytes.subarray(start, end)));
      }
      await stub.storageCommitStagedPart(
        stageId,
        key,
        uploadId,
        partNumber,
        etag,
        bytes.byteLength,
        chunkCount,
      );
      return { etag };
    } catch (err) {
      await stub.storageAbortStaged(stageId).catch(() => undefined);
      throw err;
    }
  }

  async completeMultipart(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
  ): Promise<void> {
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const finalEtag = await sha256Hex(
      ordered.map((part) => `${part.partNumber}:${part.etag}`).join(','),
    );
    await this.getStub().storageCompleteMultipart(key, uploadId, ordered, finalEtag);
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    await this.getStub().storageAbortMultipart(key, uploadId);
  }
}

/**
 * Returns a `Storage`-compatible adapter backed by `ElephantStore`'s chunked SQLite object tables.
 */
export function createDurableStorage(
  namespace: DurableObjectNamespace<ElephantStore>,
  instanceName = DEFAULT_ELEPHANT_STORE_NAME,
): Storage {
  const getStub: StubProvider = () => namespace.get(namespace.idFromName(instanceName));
  return new DurableStorage(getStub);
}
