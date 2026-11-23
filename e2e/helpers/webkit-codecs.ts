import { hostname } from 'node:os';

/** The fixture and the production renditions: H.264 High + AAC-LC in MPEG-TS. */
export const PRODUCTION_CODEC = 'video/mp4; codecs="avc1.640016,mp4a.40.2"';

export interface WebKitCodecProbe {
  /** `HTMLMediaElement.canPlayType` for {@link PRODUCTION_CODEC}. */
  canPlayType: string;
  /** `MediaSource` or `ManagedMediaSource.isTypeSupported` for the same string. */
  mseSupported: boolean;
}

/**
 * `null` when Playwright WebKit can play the production codec. A string when it cannot.
 * That string is the preflight failure. The install commands stay as they are. The last line
 * names the host that ran the gate. It is `Runner: github-actions` only when `GITHUB_RUN_ID`
 * is set and `GITHUB_JOB` is `preflight`. An empty environment, and any other job, names this machine.
 */
export function webkitCodecFailure(
  probe: WebKitCodecProbe,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const playable =
    probe.canPlayType === 'probably' || probe.canPlayType === 'maybe' || probe.mseSupported;
  if (playable) return null;
  const runner =
    env.GITHUB_RUN_ID && env.GITHUB_JOB === 'preflight' ? 'github-actions' : hostname();
  return [
    'WebKit cannot play the library video (H.264 High / AAC-LC, avc1.640016,mp4a.40.2).',
    "Playwright's Linux WebKit decodes MPEG-TS through the host GStreamer plugins.",
    'Install the browser system libraries and those plugins, then retry:',
    '',
    'npx playwright install-deps webkit',
    'sudo apt-get install -y gstreamer1.0-libav gstreamer1.0-plugins-good gstreamer1.0-plugins-bad',
    `Runner: ${runner}`,
  ].join('\n');
}
