import { describe, expect, it } from 'vitest';
import { LIBRARY_PLAYBACK_SKIP_REASON, libraryPlaybackSupported } from './playback-capability';

describe('libraryPlaybackSupported', () => {
  it('runs the check when native HLS is advertised', () => {
    expect(libraryPlaybackSupported({ nativeHls: true, mseBaseline: false })).toBe(true);
  });

  it('runs the check when a baseline Media Source codec is supported', () => {
    expect(libraryPlaybackSupported({ nativeHls: false, mseBaseline: true })).toBe(true);
  });

  it('holds the check back only when both are missing', () => {
    expect(libraryPlaybackSupported({ nativeHls: false, mseBaseline: false })).toBe(false);
  });
});

describe('LIBRARY_PLAYBACK_SKIP_REASON', () => {
  it('names the missing fixture codecs, the probe, and that Chromium is not skipped', () => {
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('avc1.640016');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('mp4a.40.2');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('application/vnd.apple.mpegurl');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('manifestIncompatibleCodecsError');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('theora');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain('Chromium');
    expect(LIBRARY_PLAYBACK_SKIP_REASON).toContain(
      'This skip runs only when this capability probe fails',
    );
  });
});
