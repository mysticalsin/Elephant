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

/**
 * True when the playhead should be moved to `startSeconds` now.
 * The first version seeks as soon as metadata exists. That is the same moment hls.js
 * requests the following segment, and on WebKit that request then never finishes.
 */
export function resumeSeekReady(input: ResumeSeek): boolean {
  return input.startSeconds > 0 && input.readyState >= 1 && !input.seeking;
}
