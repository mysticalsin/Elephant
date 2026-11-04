import type { MediaJobs, MediaJobStatus, Storage } from '@vision/core';
import { FIXTURE_FILES, FIXTURE_PREFIX } from './fixture-data.js';

function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** Rewrites every string that starts with the fixture's prefix, wherever it sits in the JSON document. */
function rewritePrefix(value: unknown, prefix: string): unknown {
  if (typeof value === 'string')
    return value.startsWith(FIXTURE_PREFIX) ? prefix + value.slice(FIXTURE_PREFIX.length) : value;
  if (Array.isArray(value)) return value.map((v) => rewritePrefix(v, prefix));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewritePrefix(v, prefix)]));
  }
  return value;
}

/**
 * Stands in for the media container where there is no Docker (local dev, e2e: MEDIA_PROVIDER=fake). Starting a
 * job copies the committed fixture (a 10 s clip: one 480p HLS rendition, poster, 3 frames, 1 audio chunk,
 * media.json with OCR text) into the job's output prefix and the job is done at once. Every job gets the same
 * content; the source object is never read. `status` is stateless, so it survives Worker restarts.
 */
export class FakeMediaJobs implements MediaJobs {
  constructor(private readonly storage: Storage) {}

  async start(job: {
    jobId: string;
    versionId: string;
    sourceKey: string;
    outputPrefix: string;
  }): Promise<void> {
    // FIXTURE_FILES lists analysis/media.json last, as the real pipeline writes it.
    for (const file of FIXTURE_FILES) {
      const bytes = decodeBase64(file.base64);
      const body =
        file.path === 'analysis/media.json'
          ? JSON.stringify(
              rewritePrefix(JSON.parse(new TextDecoder().decode(bytes)), job.outputPrefix),
            )
          : bytes;
      await this.storage.put(job.outputPrefix + file.path, body, { contentType: file.contentType });
    }
  }

  async status(): Promise<MediaJobStatus> {
    return { state: 'done', phase: 'done' };
  }
}
