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
 * preflight failure. WebKit 2370 plays when a GStreamer decoder is registered (H.264 High via avdec_h264 or
 * openh264dec, AAC-LC via avdec_aac or faad). Removing only gstreamer1.0-libav still passes. The failure is
 * the empty-registry case, and the string names a known-good install.
 */
export function webkitCodecFailure(probe: WebKitCodecProbe): string | null {
  const playable =
    probe.canPlayType === 'probably' || probe.canPlayType === 'maybe' || probe.mseSupported;
  if (playable) return null;
  return [
    'WebKit cannot play the library video (H.264 High / AAC-LC, avc1.640016,mp4a.40.2).',
    "Playwright's Linux WebKit decodes that codec through GStreamer: H.264 High via avdec_h264 or openh264dec, AAC-LC via avdec_aac or faad.",
    'Removing only gstreamer1.0-libav leaves openh264dec and faad, so playback still works. This check fails when neither canPlayType nor Media Source reports the codec, which is what an empty plugin registry does.',
    'Install a known-good set, then retry:',
    '',
    'npx playwright install-deps webkit',
    'sudo apt-get install -y gstreamer1.0-libav gstreamer1.0-plugins-good gstreamer1.0-plugins-bad',
  ].join('\n');
}
