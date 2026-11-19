/**
 * The upload source. It reads one file into a knowledge item and stops at the port:
 * the store and the object keys live with the caller.
 */

import {
  AppError,
  feedKnowledge,
  sha256HexBytes,
  titleFromFilename,
  uploadKnowledgeSource,
  type KnowledgeKind,
  type RightsFacts,
} from '@vision/core';
import { extractDocument, MAX_KNOWLEDGE_BYTES } from './parse.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const BY_EXTENSION: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  docx: DOCX,
  xlsx: XLSX,
  pptx: PPTX,
  txt: 'text/plain',
  md: 'text/markdown',
};

const UNREVIEWED: RightsFacts = {
  status: 'unreviewed',
  audience: null,
  channels: [],
  expiresAt: null,
  reviewDueAt: null,
};

export interface UploadDraft {
  item: ReturnType<typeof feedKnowledge>;
  bytes: Uint8Array;
  mediaType: string;
}

function extensionOf(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

function locatorName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  let cleaned = '';
  for (const char of base.trim()) {
    if (char.charCodeAt(0) >= 32) cleaned += char;
  }
  return cleaned === '' ? 'file' : cleaned.slice(0, 200);
}

/** Extension decides the type. An empty or generic browser type is accepted; a conflicting type is not. */
export function mediaTypeFor(filename: string, declared: string): string | null {
  const mediaType = BY_EXTENSION[extensionOf(filename)];
  if (!mediaType) return null;
  if (declared === '' || declared === 'application/octet-stream' || declared === mediaType)
    return mediaType;
  if (
    mediaType === 'text/markdown' &&
    (declared === 'text/plain' || declared === 'text/x-markdown')
  ) {
    return mediaType;
  }
  return null;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.byteLength < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46];
const ZIP_MAGIC = [0x50, 0x4b];

function isPdf(bytes: Uint8Array): boolean {
  return startsWith(bytes, PDF_MAGIC);
}

function isZip(bytes: Uint8Array): boolean {
  return startsWith(bytes, ZIP_MAGIC);
}

/** The claimed type has to match the leading bytes. Text must not be a PDF or a zip. */
function magicMatches(mediaType: string, bytes: Uint8Array): boolean {
  if (mediaType === 'application/pdf') return isPdf(bytes);
  if (mediaType === DOCX || mediaType === XLSX || mediaType === PPTX) return isZip(bytes);
  if (mediaType === 'text/plain' || mediaType === 'text/markdown')
    return !isPdf(bytes) && !isZip(bytes);
  return false;
}

function optional(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function yearOf(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  if (!/^\d{4}$/.test(value.trim())) throw new AppError('validation', 'That year is not available');
  return Number(value.trim());
}

/**
 * Checks size and type before reading the text. Errors are fixed sentences: the name and the
 * bytes are not copied into them.
 */
export async function readUpload(
  file: File,
  meta: {
    title?: string | undefined;
    kind?: string | undefined;
    label?: string | undefined;
    confidentiality?: string | undefined;
    region?: string | undefined;
    client?: string | undefined;
    sector?: string | undefined;
    year?: string | undefined;
    author?: string | undefined;
    webUrl?: string | undefined;
  },
  actorId: string,
  at: number,
): Promise<UploadDraft> {
  if (file.size === 0) throw new AppError('validation', 'That file is empty');
  if (file.size > MAX_KNOWLEDGE_BYTES) throw new AppError('validation', 'That file is too large');
  const mediaType = mediaTypeFor(file.name, file.type);
  if (!mediaType) throw new AppError('validation', 'That file type is not supported');

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) throw new AppError('validation', 'That file is empty');
  if (bytes.byteLength > MAX_KNOWLEDGE_BYTES)
    throw new AppError('validation', 'That file is too large');
  if (!magicMatches(mediaType, bytes))
    throw new AppError('validation', 'That file type is not supported');
  // Hash a stable copy. Parsers may detach the buffer they receive.
  const stored = new Uint8Array(bytes.byteLength);
  stored.set(bytes);
  const contentSha256 = await sha256HexBytes(stored);
  const text = await extractDocument(stored.slice(), mediaType);
  const title = optional(meta.title) ?? titleFromFilename(locatorName(file.name));
  const item = feedKnowledge(uploadKnowledgeSource(), {
    provenance: {
      adapter: 'upload',
      tenantId: 'local',
      sourceId: 'upload',
      locator: {
        adapter: 'upload',
        filename: locatorName(file.name),
        mediaType,
        byteSize: bytes.byteLength,
      },
      title,
      webUrl: optional(meta.webUrl),
      author: optional(meta.author),
      sourceModifiedAt: null,
      retrievedAt: at,
      retrievedBy: actorId,
      contentSha256,
      rights: UNREVIEWED,
      confidentiality: optional(meta.confidentiality) ?? 'internal',
      region: optional(meta.region),
    },
    text,
    kind: (optional(meta.kind) ?? 'other') as KnowledgeKind,
    label: optional(meta.label) ?? 'sales_knowledge',
    client: optional(meta.client),
    sector: optional(meta.sector),
    year: yearOf(meta.year),
  });
  return { item, bytes, mediaType };
}
