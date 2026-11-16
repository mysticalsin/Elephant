/** What the player can see when deciding whether to move the playhead to a start time. */
export interface ResumeSeek {
  /** Seconds. Zero means play from the beginning. */
  startSeconds: number;
  /** `HTMLMediaElement.readyState`. */
  readyState: number;
  seeking: boolean;
  /** Segment requests that have started and not yet finished. */
  inflight: number;
  /** Buffered ranges, in seconds. */
  buffered: ReadonlyArray<readonly [number, number]>;
  currentTime: number;
}

const HAVE_METADATA = 1;
/** A playhead this close to the start time is already there. */
const AT_START_SECONDS = 0.25;

/**
 * True when the playhead should be moved to `startSeconds` now.
 *
 * hls.js's `startPosition` assigns `currentTime` inside the first fragment's buffered
 * callback, in the same turn it requests the next segment. On WebKit that seek can
 * leave the next request unfinished, so the playhead stays at 0 and the duration never
 * arrives. Wait until nothing is downloading, the element is not already seeking, and a
 * buffered range actually covers the start time. Then the seek does not depend on a
 * segment that is still on the wire.
 */
export function resumeSeekReady(input: ResumeSeek): boolean {
  if (!(input.startSeconds > 0) || input.inflight > 0 || input.seeking) return false;
  if (input.readyState < HAVE_METADATA) return false;
  if (Math.abs(input.currentTime - input.startSeconds) < AT_START_SECONDS) return false;
  return input.buffered.some(
    ([start, end]) => start <= input.startSeconds + 0.05 && end >= input.startSeconds,
  );
}
