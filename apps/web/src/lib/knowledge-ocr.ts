/**
 * Decides how a file becomes text before it is uploaded.
 * A text layer is used as-is. A scan or an image is read in this browser with Tesseract,
 * whose wasm and English data are served from /assets/tesseract. No model call.
 */

import { textLayerUsable } from '@vision/core';

export class PrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrepareError';
  }
}

export interface OcrPage {
  page: number;
  confidence: number;
}

export interface ReviewedText {
  kind: 'review';
  text: string;
  confidence: number;
  pages: OcrPage[];
}

export interface DirectFile {
  kind: 'direct';
}

export type PreparedFile = ReviewedText | DirectFile;

interface OcrEngine {
  recognize(image: Blob): Promise<{ data: { text: string; confidence: number } }>;
  terminate(): Promise<unknown>;
}

interface WorkerOptions {
  workerPath: string;
  corePath: string;
  langPath: string;
  workerBlobURL: boolean;
  gzip: boolean;
  cacheMethod: string;
  logger: (message: { status: string; progress: number }) => void;
}

type CreateWorker = (langs: string, oem: number, options: WorkerOptions) => Promise<OcrEngine>;

function extension(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

export function isPdfFile(file: File): boolean {
  return extension(file.name) === 'pdf' || file.type === 'application/pdf';
}

function isImageFile(file: File): boolean {
  const ext = extension(file.name);
  return (
    ext === 'png' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/jpeg'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asset(path: string): string {
  return new URL(path, window.location.origin).href;
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

async function loadCreateWorker(): Promise<CreateWorker> {
  const loaded: unknown = await import('tesseract.js');
  if (isRecord(loaded) && typeof loaded['createWorker'] === 'function') {
    return loaded['createWorker'] as CreateWorker;
  }
  if (
    isRecord(loaded) &&
    isRecord(loaded['default']) &&
    typeof loaded['default']['createWorker'] === 'function'
  ) {
    return loaded['default']['createWorker'] as CreateWorker;
  }
  throw new PrepareError('That file could not be read');
}

async function recogniseBlobs(
  blobs: readonly Blob[],
  onProgress: (ratio: number) => void,
): Promise<ReviewedText> {
  onProgress(0);
  const createWorker = await loadCreateWorker();
  const worker = await createWorker('eng', 1, {
    workerPath: asset('/assets/tesseract/worker.min.js'),
    corePath: asset('/assets/tesseract/tesseract-core-lstm.wasm.js'),
    langPath: asset('/assets/tesseract'),
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress(message.progress);
    },
  });
  try {
    const pages: OcrPage[] = [];
    const parts: string[] = [];
    for (let index = 0; index < blobs.length; index += 1) {
      const blob = blobs[index];
      if (!blob) continue;
      const result = await worker.recognize(blob);
      const confidence = clampConfidence(result.data.confidence);
      pages.push({ page: index + 1, confidence });
      const text = result.data.text.trim();
      if (text !== '') parts.push(text);
      onProgress((index + 1) / blobs.length);
    }
    const confidence =
      pages.length === 0 ? 0 : pages.reduce((min, page) => Math.min(min, page.confidence), 100);
    return { kind: 'review', text: parts.join('\n\n'), confidence, pages };
  } finally {
    await worker.terminate();
  }
}

async function pageImages(file: File): Promise<Blob[]> {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await getDocumentProxy(data.slice());
  const pageCount = doc.numPages;
  const closable = doc as { destroy?: () => Promise<void> };
  await closable.destroy?.().catch(() => undefined);
  if (pageCount > 200) throw new PrepareError('That file is too large');
  const blobs: Blob[] = [];
  for (let page = 1; page <= pageCount; page += 1) {
    const png = await renderPageAsImage(data.slice(), page, { width: 1400 });
    blobs.push(new Blob([png], { type: 'image/png' }));
  }
  return blobs;
}

async function pdfText(file: File): Promise<string | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await getDocumentProxy(data.slice());
    try {
      const extracted = await extractText(doc, { mergePages: true });
      return extracted.text;
    } finally {
      const closable = doc as { destroy?: () => Promise<void> };
      await closable.destroy?.().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

/** Text layer first. Images, and PDF pages without one, come back for review. */
export async function prepareKnowledgeFile(
  file: File,
  onProgress: (ratio: number) => void,
): Promise<PreparedFile> {
  if (isImageFile(file)) {
    try {
      return await recogniseBlobs([file], onProgress);
    } catch (err) {
      if (err instanceof PrepareError) throw err;
      throw new PrepareError('That file could not be read');
    }
  }
  if (!isPdfFile(file)) return { kind: 'direct' };
  const text = await pdfText(file);
  if (text !== null && textLayerUsable(text)) return { kind: 'direct' };
  if (text === null) return { kind: 'direct' };
  return recogniseDocument(file, onProgress);
}

/** Used when the server finds no text layer after the browser thought the file was ready. */
export async function recogniseDocument(
  file: File,
  onProgress: (ratio: number) => void,
): Promise<ReviewedText> {
  try {
    if (isImageFile(file)) return await recogniseBlobs([file], onProgress);
    if (!isPdfFile(file)) throw new PrepareError('That file could not be read');
    const blobs = await pageImages(file);
    return await recogniseBlobs(blobs, onProgress);
  } catch (err) {
    if (err instanceof PrepareError) throw err;
    throw new PrepareError('That file could not be read');
  }
}
