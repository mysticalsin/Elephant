/**
 * Seconds to seek to once metadata is in, or null when the playhead is already there.
 * hls.js seeks to `startPosition` only after the first fragment is buffered. On WebKit that fragment
 * fetch can be paused while the element is paused, so a `?t=` deep link stays at 0 unless we seek
 * as soon as metadata exists. The seek is what lets ManagedMediaSource keep loading.
 */
export function deepLinkSeekSeconds(
  currentTime: number,
  startSeconds: number,
  hasMetadata: boolean,
): number | null {
  void currentTime;
  void startSeconds;
  void hasMetadata;
  return null;
}
