import {
  PLAYBACK_MAX_DELTA_MS,
  applyTransition,
  initialPlayback,
  transitionPlayback,
  type PlaybackEffect,
  type PlaybackState,
  type TransitionLog,
} from '@vision/core';

/** What the player reports for analytics. `positionMs` is the playhead; `watchedDeltaMs` is time played since the last event. */
export interface PlayerEvent {
  type: 'play' | 'progress' | 'complete';
  positionMs: number;
  watchedDeltaMs: number;
}

export const HEARTBEAT_MS = 10_000;
/** The most one event may claim: a frozen tab must not report minutes of watching it did not do. */
export const MAX_DELTA_MS = PLAYBACK_MAX_DELTA_MS;

/**
 * Turns the video element's state changes into analytics events. Call `playing()` when frames are actually
 * playing (not when play was merely requested) and `stopped()` on pause, stall, hidden tab or error; `ended()`
 * when the video finishes. Watch time is wall-time between those calls, so buffering and pauses never count.
 * Whether an event is sent to the server is decided by the caller.
 */
export class PlaybackTracker {
  private state: PlaybackState = initialPlayback();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly emit: (event: PlayerEvent) => void,
    private readonly position: () => number,
    private readonly log?: TransitionLog,
  ) {}

  playing(): void {
    this.dispatch({ type: 'play', now: Date.now(), positionMs: this.position() });
  }

  /** Pause, stall or hidden tab: report what was played so far and stop counting. */
  stopped(): void {
    this.dispatch({ type: 'stop', now: Date.now(), positionMs: this.position() });
  }

  /** The video reached its end: report the rest, then `complete`. The next `playing()` is a new view. */
  ended(positionMs: number): void {
    this.dispatch({ type: 'end', now: Date.now(), positionMs });
  }

  destroy(): void {
    this.dispatch({ type: 'destroy', now: Date.now(), positionMs: this.position() });
  }

  /**
   * Reports what was played since the last event and keeps counting. For a hidden tab, whose video may carry on
   * playing but whose timers run late.
   */
  flush(): void {
    this.dispatch({ type: 'flush', now: Date.now(), positionMs: this.position() });
  }

  private dispatch(event: Parameters<typeof transitionPlayback>[1]): void {
    const applied = applyTransition(this.state, transitionPlayback(this.state, event), this.log);
    this.state = applied.state;
    for (const effect of applied.effects) this.run(effect);
  }

  private run(effect: PlaybackEffect): void {
    if (effect.type === 'startHeartbeat') {
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(() => this.flush(), HEARTBEAT_MS);
      return;
    }
    if (effect.type === 'stopHeartbeat') {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    if (effect.type === 'play') {
      this.emit({ type: 'play', positionMs: effect.positionMs, watchedDeltaMs: 0 });
      return;
    }
    if (effect.type === 'progress') {
      this.emit({
        type: 'progress',
        positionMs: effect.positionMs,
        watchedDeltaMs: effect.watchedDeltaMs,
      });
      return;
    }
    this.emit({ type: 'complete', positionMs: effect.positionMs, watchedDeltaMs: 0 });
  }
}
