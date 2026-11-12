import { test, type Page } from '@playwright/test';

/**
 * The same decision the player makes before it shows "This browser cannot play the video":
 * native HLS is advertised, or Media Source accepts one of the baseline codecs hls.js requires.
 * ManagedMediaSource is preferred, matching hls.js.
 */
export interface PlaybackCapability {
  nativeHls: boolean;
  mseBaseline: boolean;
}

const MSE_TYPES = [
  'video/mp4; codecs="avc1.42E01E,mp4a.40.2"',
  'video/mp4; codecs="av01.0.01M.08"',
  'video/mp4; codecs="vp09.00.50.08"',
  'audio/mp4; codecs="mp4a.40.2"',
  'audio/mp4; codecs="fLaC"',
] as const;

export const UNSUPPORTED_TITLE = 'This browser cannot play the video';

/**
 * Why a watching check is held back on this machine. Chromium does not match the probe,
 * so this reason is never the result there.
 */
export const LIBRARY_PLAYBACK_SKIP_REASON =
  'Playwright WebKit on Linux cannot play the library HLS fixture (H.264 High avc1.640016 + AAC-LC mp4a.40.2). ' +
  'MediaSource.isTypeSupported and ManagedMediaSource.isTypeSupported are false for avc1.42E01E, avc1.640016, mp4a.40.2, vp09.00.50.08, av01.0.01M.08 and fLaC, ' +
  'and video.canPlayType(\'application/vnd.apple.mpegurl\') is empty, so the player shows "This browser cannot play the video" before it loads any media. ' +
  'A minimal page of the same fixture crashes that WebKit build when the file is set as video.src, and hls.js reports manifestIncompatibleCodecsError for avc1.640016,mp4a.40.2. ' +
  'video/ogg; codecs=theora is the only type it advertises, and Theora cannot exercise HLS grant refresh or segment playback, so the fixture is not replaced. ' +
  'Chromium plays the same fixture (Hls.isSupported is true and hls.js reaches playing at 854x480) and is not skipped. ' +
  'This skip runs only when this capability probe fails.';

export function libraryPlaybackSupported(snapshot: PlaybackCapability): boolean {
  return snapshot.nativeHls || snapshot.mseBaseline;
}

/** Reads the probe from the browser this page belongs to. An empty document is enough. */
export async function readPlaybackCapability(page: Page): Promise<PlaybackCapability> {
  return page.evaluate(
    (types) => {
      const video = document.createElement('video');
      const g = globalThis as {
        MediaSource?: { isTypeSupported?: (type: string) => boolean };
        ManagedMediaSource?: { isTypeSupported?: (type: string) => boolean };
        WebKitMediaSource?: { isTypeSupported?: (type: string) => boolean };
      };
      const supports = (g.ManagedMediaSource ?? g.MediaSource ?? g.WebKitMediaSource)
        ?.isTypeSupported;
      const mseBaseline = typeof supports === 'function' && types.some((type) => supports(type));
      return {
        nativeHls: video.canPlayType('application/vnd.apple.mpegurl') !== '',
        mseBaseline,
      };
    },
    [...MSE_TYPES],
  );
}

/** Holds the current test back only when this browser cannot play the library video. */
export async function skipIfLibraryVideoCannotPlay(page: Page): Promise<void> {
  const snapshot = await readPlaybackCapability(page);
  test.skip(!libraryPlaybackSupported(snapshot), LIBRARY_PLAYBACK_SKIP_REASON);
}

/**
 * The player has settled: either the Play control (it can play) or the unsupported alert.
 * Checks that do not need the picture to move use this instead of waiting only for Play.
 */
export function playControlOrUnsupported(page: Page) {
  return page
    .getByRole('button', { name: 'Play', exact: true })
    .or(page.getByRole('heading', { name: UNSUPPORTED_TITLE }));
}
