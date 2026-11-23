import { describe, expect, it } from 'vitest';
import { webkitCodecFailure } from './webkit-codecs';

describe('webkitCodecFailure', () => {
  it('names the install commands when WebKit cannot play avc1.640016 and mp4a.40.2', () => {
    const message = webkitCodecFailure({ canPlayType: '', mseSupported: false });
    expect(message).not.toBeNull();
    expect(message).toContain('npx playwright install-deps webkit');
    expect(message).toContain('gstreamer1.0-libav');
    expect(message).toContain('gstreamer1.0-plugins-good');
    expect(message).toContain('gstreamer1.0-plugins-bad');
    expect(webkitCodecFailure({ canPlayType: '', mseSupported: false }, {})).toContain(
      'Runner: local-substitute',
    );
    expect(
      webkitCodecFailure({ canPlayType: '', mseSupported: false }, { GITHUB_RUN_ID: '1' }),
    ).toContain('Runner: github-actions');
  });

  it('passes when the production codec is supported', () => {
    expect(webkitCodecFailure({ canPlayType: 'probably', mseSupported: true })).toBeNull();
    expect(webkitCodecFailure({ canPlayType: '', mseSupported: true })).toBeNull();
    expect(webkitCodecFailure({ canPlayType: 'maybe', mseSupported: false })).toBeNull();
  });
});
