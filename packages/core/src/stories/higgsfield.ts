/** Higgsfield's public API. Credentials stay on the server. */
export const HIGGSFIELD_ORIGIN = 'https://api.higgsfield.ai';

/** Soul stills. Documented at https://docs.higgsfield.ai/docs */
export const HIGGSFIELD_SOUL_STILL = `${HIGGSFIELD_ORIGIN}/higgsfield-ai/soul/v2/standard`;

/** Kling image-to-video. The clip needs a public image URL. */
export const HIGGSFIELD_KLING_CLIP = `${HIGGSFIELD_ORIGIN}/kling-video/v2.5-turbo/standard/image-to-video`;

/** A request id that is not a real generation. A 404 means the key was accepted. */
export const HIGGSFIELD_PROBE_ID = '00000000-0000-4000-8000-000000000000';

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function higgsfieldAuthorization(keyId: string, secret: string): string {
  return `Key ${keyId}:${secret}`;
}

export function higgsfieldStatusUrl(requestId: string): string | null {
  if (!REQUEST_ID.test(requestId)) return null;
  return `${HIGGSFIELD_ORIGIN}/requests/${requestId}/status`;
}

/**
 * A probe against a request that does not exist.
 * 401 or 403 means the key was refused. 404 or 200 means the key was accepted.
 */
export function interpretHiggsfieldProbe(status: number): 'connected' | 'rejected' | 'unavailable' {
  if (status === 401 || status === 403) return 'rejected';
  if (status === 200 || status === 404) return 'connected';
  return 'unavailable';
}
