import { hostname } from 'node:os';
import { describe, expect, it } from 'vitest';
import { webkitCodecFailure } from './webkit-codecs';

function runnerLine(message: string | null): string {
  const line = message?.split('\n').at(-1) ?? '';
  expect(line).toMatch(/^Runner: \S+$/);
  return line;
}

describe('webkitCodecFailure', () => {
  it('names the install commands when WebKit cannot play avc1.640016 and mp4a.40.2', () => {
    const message = webkitCodecFailure({ canPlayType: '', mseSupported: false });
    expect(message).not.toBeNull();
    expect(message).toContain('npx playwright install-deps webkit');
    expect(message).toContain('gstreamer1.0-libav');
    expect(message).toContain('gstreamer1.0-plugins-good');
    expect(message).toContain('gstreamer1.0-plugins-bad');
    expect(runnerLine(webkitCodecFailure({ canPlayType: '', mseSupported: false }, {}))).toBe(
      `Runner: ${hostname()}`,
    );
    expect(
      runnerLine(
        webkitCodecFailure(
          { canPlayType: '', mseSupported: false },
          { GITHUB_RUN_ID: '1', GITHUB_JOB: 'preflight' },
        ),
      ),
    ).toBe('Runner: github-actions');
    expect(
      runnerLine(
        webkitCodecFailure(
          { canPlayType: '', mseSupported: false },
          { GITHUB_RUN_ID: '1', GITHUB_JOB: 'node' },
        ),
      ),
    ).toBe(`Runner: ${hostname()}`);
  });

  it('passes when the production codec is supported', () => {
    expect(webkitCodecFailure({ canPlayType: 'probably', mseSupported: true })).toBeNull();
    expect(webkitCodecFailure({ canPlayType: '', mseSupported: true })).toBeNull();
    expect(webkitCodecFailure({ canPlayType: 'maybe', mseSupported: false })).toBeNull();
  });
});
