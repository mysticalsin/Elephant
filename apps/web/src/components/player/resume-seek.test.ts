import { describe, expect, it } from 'vitest';
import { resumeSeekReady, type ResumeSeek } from './resume-seek';

/** The first fixture segment covers 0.2s–6s after hls.js shifts its 1.6s timestamps. */
const covered: ResumeSeek = {
  startSeconds: 2,
  readyState: 1,
  seeking: false,
  inflight: 0,
  buffered: [[0.2, 6]],
  currentTime: 0,
};

describe('resumeSeekReady', () => {
  it('waits while a segment request is still in flight', () => {
    expect(resumeSeekReady({ ...covered, inflight: 1 })).toBe(false);
  });

  it('waits until the start time is inside a buffered range', () => {
    expect(resumeSeekReady({ ...covered, buffered: [[0.2, 1.5]] })).toBe(false);
  });

  it('seeks once metadata is in, nothing is downloading, and the start time is buffered', () => {
    expect(resumeSeekReady(covered)).toBe(true);
  });

  it('does not seek again once the playhead is already there', () => {
    expect(resumeSeekReady({ ...covered, currentTime: 2.05 })).toBe(false);
  });

  it('does not seek when playback starts at the beginning', () => {
    expect(resumeSeekReady({ ...covered, startSeconds: 0 })).toBe(false);
  });
});
