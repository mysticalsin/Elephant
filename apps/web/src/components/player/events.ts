/** What the player reports for analytics. `positionMs` is the playhead; `watchedDeltaMs` is time played since the last event. */
export interface PlayerEvent {
  type: 'play' | 'progress' | 'complete';
  positionMs: number;
  watchedDeltaMs: number;
}

export const HEARTBEAT_MS = 10_000;
/** The most one event may claim: a frozen tab must not report minutes of watching it did not do. */
export const MAX_DELTA_MS = 15_000;

/**
 * Turns the video element's state changes into analytics events. Call `playing()` when frames are actually
 * playing (not when play was merely requested) and `stopped()` on pause, stall, hidden tab or error; `ended()`
 * when the video finishes. Watch time is wall-time between those calls, so buffering and pauses never count.
 */
export class PlaybackTracker {
  private since: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;

  constructor(
    private readonly emit: (event: PlayerEvent) => void,
    private readonly position: () => number,
  ) {}

  playing(): void {
    if (this.since !== null) return;
    if (!this.started) {
      this.started = true;
      this.emit({ type: 'play', positionMs: Math.round(this.position()), watchedDeltaMs: 0 });
    }
    this.since = Date.now();
    this.timer = setInterval(() => this.flush(), HEARTBEAT_MS);
  }

  /** Pause, stall or hidden tab: report what was played so far and stop counting. */
  stopped(): void {
    if (this.since === null) return;
    this.flush();
    this.halt();
  }

  /** The video reached its end: report the rest, then `complete`. The next `playing()` is a new view. */
  ended(positionMs: number): void {
    this.stopped();
    this.started = false;
    this.emit({ type: 'complete', positionMs: Math.round(positionMs), watchedDeltaMs: 0 });
  }

  destroy(): void {
    this.stopped();
  }

  /**
   * Reports what was played since the last event and keeps counting. For a hidden tab, whose video may carry on
   * playing but whose timers run late.
   */
  flush(): void {
    if (this.since === null) return;
    const now = Date.now();
    const delta = Math.min(MAX_DELTA_MS, Math.max(0, now - this.since));
    this.since = now;
    if (delta > 0) {
      this.emit({
        type: 'progress',
        positionMs: Math.round(this.position()),
        watchedDeltaMs: delta,
      });
    }
  }

  private halt(): void {
    this.since = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
