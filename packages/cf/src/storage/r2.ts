import type { ByteRange, Storage, StorageBody, StoredObject, StoredObjectInfo } from '@vision/core';

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';
/** R2 accepts at most 1000 keys per delete call and returns at most 1000 per list page. */
const BATCH = 1000;

function infoOf(object: R2Object): StoredObjectInfo {
  return {
    size: object.size,
    contentType: object.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE,
    etag: object.etag,
  };
}

/** The bytes a ranged read served. workerd reports `offset`, `length` and `suffix` keys, unset ones undefined. */
function servedRange(object: R2Object): { offset: number; length: number } | undefined {
  const r = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (!r) return undefined;
  if (r.suffix !== undefined) {
    const length = Math.min(r.suffix, object.size);
    return { offset: object.size - length, length };
  }
  const offset = r.offset ?? 0;
  return { offset, length: r.length ?? object.size - offset };
}

/**
 * A stream R2 can accept needs a known length. When the caller knows it, pipe through a
 * FixedLengthStream: workerd then fails the write if the stream carries more or fewer bytes.
 */
function withKnownLength(
  body: ReadableStream<Uint8Array> | Uint8Array,
  size: number | undefined,
): { value: ReadableStream | Uint8Array; piped: Promise<void> } {
  if (body instanceof Uint8Array || size === undefined)
    return { value: body, piped: Promise.resolve() };
  const fixed = new FixedLengthStream(size);
  // A failure on the source side also errors `fixed.readable`, which fails the upload that reads it.
  const piped = body.pipeTo(fixed.writable).catch(() => undefined);
  return { value: fixed.readable, piped };
}

/** Storage over an R2 bucket binding (multipart through the binding, no S3 API or credentials). */
export class R2Storage implements Storage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(
    key: string,
    body: StorageBody,
    opts: { contentType: string; size?: number },
  ): Promise<void> {
    const { value, piped } =
      typeof body === 'string'
        ? { value: body, piped: Promise.resolve() }
        : withKnownLength(body, opts.size);
    await this.bucket.put(key, value, { httpMetadata: { contentType: opts.contentType } });
    await piped;
  }

  async get(key: string, opts?: { range?: ByteRange }): Promise<StoredObject | null> {
    const object = await this.bucket.get(key, opts?.range ? { range: opts.range } : undefined);
    if (!object) return null;
    // Without a requested range workerd still reports the whole object as its range; hide that.
    const range = opts?.range ? servedRange(object) : undefined;
    return { ...infoOf(object), body: object.body, ...(range ? { range } : {}) };
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const object = await this.bucket.head(key);
    return object ? infoOf(object) : null;
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async deletePrefix(prefix: string): Promise<void> {
    // Not paged by cursor: each pass removes what it listed, so the next list starts fresh.
    for (;;) {
      const { objects } = await this.bucket.list({ prefix, limit: BATCH });
      if (objects.length === 0) return;
      await this.bucket.delete(objects.map((o) => o.key));
    }
  }

  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const out: { key: string; size: number }[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.bucket.list({ prefix, limit: BATCH, ...(cursor ? { cursor } : {}) });
      for (const o of page.objects) out.push({ key: o.key, size: o.size });
      if (!page.truncated) return out;
      cursor = page.cursor;
    }
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    const upload = await this.bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
    return upload.uploadId;
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream<Uint8Array> | Uint8Array,
    opts?: { size?: number },
  ): Promise<{ etag: string }> {
    const { value, piped } = withKnownLength(body, opts?.size);
    const part = await this.bucket
      .resumeMultipartUpload(key, uploadId)
      .uploadPart(partNumber, value);
    await piped;
    return { etag: part.etag };
  }

  async completeMultipart(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
  ): Promise<void> {
    await this.bucket.resumeMultipartUpload(key, uploadId).complete(parts);
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    await this.bucket.resumeMultipartUpload(key, uploadId).abort();
  }
}
