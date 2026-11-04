import type { Storage } from './ports.js';

/** Reads a whole object into memory; null when the key does not exist. For small objects (manifests, JPEG frames, audio chunks). */
export async function readObjectBytes(storage: Storage, key: string): Promise<Uint8Array | null> {
  const object = await storage.get(key);
  if (!object) return null;
  const reader = object.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** The bytes as a standalone ArrayBuffer (what the AI port takes). */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}
