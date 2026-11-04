import { useEffect, useState, type RefObject } from 'react';

export interface VideoState {
  /** Seconds. */
  time: number;
  duration: number;
  /** Seconds: how far ahead of the playhead is loaded. */
  bufferedEnd: number;
  paused: boolean;
  ended: boolean;
  /** Playback wants to run but is waiting for data. */
  buffering: boolean;
  volume: number;
  muted: boolean;
  rate: number;
}

function snapshot(el: HTMLVideoElement): VideoState {
  let bufferedEnd = 0;
  for (let i = 0; i < el.buffered.length; i++) {
    if (el.buffered.start(i) <= el.currentTime + 0.5 && el.buffered.end(i) >= el.currentTime) {
      bufferedEnd = el.buffered.end(i);
    }
  }
  return {
    time: el.currentTime,
    duration: Number.isFinite(el.duration) ? el.duration : 0,
    bufferedEnd,
    paused: el.paused,
    ended: el.ended,
    buffering: !el.paused && !el.ended && el.readyState < 3,
    volume: el.volume,
    muted: el.muted,
    rate: el.playbackRate,
  };
}

const EVENTS = [
  'timeupdate',
  'durationchange',
  'progress',
  'play',
  'pause',
  'playing',
  'waiting',
  'seeking',
  'seeked',
  'canplay',
  'ended',
  'volumechange',
  'ratechange',
  'loadedmetadata',
  'emptied',
] as const;

/** The <video> element's state as React state, updated on the media events (about 4 times a second while playing). */
export function useVideoState(video: RefObject<HTMLVideoElement | null>): VideoState {
  const [state, setState] = useState<VideoState>({
    time: 0,
    duration: 0,
    bufferedEnd: 0,
    paused: true,
    ended: false,
    buffering: false,
    volume: 1,
    muted: false,
    rate: 1,
  });
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const update = () => setState(snapshot(el));
    for (const name of EVENTS) el.addEventListener(name, update);
    update();
    return () => {
      for (const name of EVENTS) el.removeEventListener(name, update);
    };
  }, [video]);
  return state;
}
