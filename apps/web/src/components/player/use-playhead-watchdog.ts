import { useEffect, type RefObject } from 'react';

const CHECK_MS = 1_000;
/** Consecutive checks with a motionless playhead before the video is nudged. */
const FROZEN_CHECKS = 2;

/**
 * Safari's media clock occasionally never starts although the video reports `playing` with data buffered (seen
 * right after hls.js steps over the small gap at the start of the stream). A playhead that has not moved for two
 * seconds while the video is supposed to be running, has data and is not seeking is restarted with pause and play.
 */
export function usePlayheadWatchdog(video: RefObject<HTMLVideoElement | null>): void {
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let last = -1;
    let frozen = 0;
    const timer = setInterval(() => {
      const running =
        !el.paused &&
        !el.ended &&
        !el.seeking &&
        el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA &&
        document.visibilityState === 'visible';
      if (!running) {
        last = -1;
        frozen = 0;
        return;
      }
      frozen = el.currentTime === last ? frozen + 1 : 0;
      last = el.currentTime;
      if (frozen >= FROZEN_CHECKS) {
        frozen = 0;
        el.pause();
        el.play().catch(() => undefined);
      }
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [video]);
}
