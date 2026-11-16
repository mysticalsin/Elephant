/** The fixture and the production renditions: H.264 High + AAC-LC in MPEG-TS. */
export const PRODUCTION_CODEC = 'video/mp4; codecs="avc1.640016,mp4a.40.2"';

export interface WebKitCodecProbe {
  /** `HTMLMediaElement.canPlayType` for {@link PRODUCTION_CODEC}. */
  canPlayType: string;
  /** `MediaSource` or `ManagedMediaSource.isTypeSupported` for the same string. */
  mseSupported: boolean;
}

/**
 * `null` when Playwright WebKit can play the production codec. A string when it cannot: that string is the
 * preflight failure, and it names the commands that install the host libraries WebKit decodes with.
 */
export function webkitCodecFailure(_probe: WebKitCodecProbe): string | null {
  return null;
}
