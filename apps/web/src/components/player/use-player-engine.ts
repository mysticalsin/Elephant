import {
  applyTransition,
  initialPlayerEngine,
  transitionPlayerEngine,
  type PlayerEngineEvent,
  type PlayerEngineState,
  type PlayerErrorKind,
  type PlayerLevel,
  type TransitionLog,
} from '@vision/core';
import Hls, { type Level } from 'hls.js';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '@/lib/api';
import { GrantManager, createGrantLoader, type GrantSource } from './grant-loader';
import { forwardBufferSeconds, resumeStep } from './resume-seek';

export type { PlayerErrorKind };

export type QualityLevel = PlayerLevel;

export interface EngineState {
  phase: PlayerEngineState['status'];
  error: PlayerErrorKind | null;
  levels: readonly QualityLevel[];
  /** The level the viewer chose; -1 is Auto. */
  chosen: number;
  /** The level playing now. */
  active: number;
}

const playerLog: TransitionLog = (event, data) => {
  console.warn(event, data);
};

function toView(state: PlayerEngineState): EngineState {
  return {
    phase: state.status,
    error: state.status === 'error' ? state.error : null,
    levels: state.levels,
    chosen: state.chosen,
    active: state.active,
  };
}

const NATIVE_HLS = 'application/vnd.apple.mpegurl';

function classifyGrantError(err: unknown): PlayerErrorKind {
  if (err instanceof ApiError) return err.status === 0 ? 'network' : 'unavailable';
  return 'network';
}

/**
 * Connects a <video> to a grant-backed HLS stream: hls.js (MSE, including Safari's ManagedMediaSource) when it
 * is supported, otherwise the browser's own HLS with a grant that lasts the whole video. Returns the quality
 * levels, the loading and error state, and `retry`, which rebuilds the pipeline from the current position
 * with a fresh grant. `startAtMs` is where the first load starts. Changing `sourceKey` swaps in the stream of the `source`
 * passed with it, in place (a fullscreen player stays fullscreen).
 */
export function usePlayerEngine(
  video: RefObject<HTMLVideoElement | null>,
  source: GrantSource,
  startAtMs = 0,
  sourceKey = '',
  /** Set `cancelled` when the viewer seeks, so a pending start time is not applied later. */
  resumeHold?: RefObject<{ cancelled: boolean }>,
) {
  const [machine, setMachine] = useState<PlayerEngineState>(initialPlayerEngine);
  const [attempt, setAttempt] = useState(0);
  const hlsRef = useRef<Hls | null>(null);
  const machineRef = useRef(machine);
  machineRef.current = machine;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const resumeAt = useRef(Math.max(0, startAtMs) / 1000);
  // A different `sourceKey` is a different video: it starts from the beginning, not from where the last one was.
  const loadedKey = useRef(sourceKey);
  if (loadedKey.current !== sourceKey) {
    loadedKey.current = sourceKey;
    resumeAt.current = 0;
  }

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (resumeHold) resumeHold.current.cancelled = false;
    let cancelled = false;
    let manager: GrantManager | null = null;
    let hls: Hls | null = null;
    let removePlace = () => {};
    const apply = (event: PlayerEngineEvent) => {
      setMachine((current) => {
        const next = applyTransition(
          current,
          transitionPlayerEngine(current, event),
          playerLog,
        ).state;
        machineRef.current = next;
        return next;
      });
    };
    apply({ type: 'reset' });

    const fail = (error: PlayerErrorKind) => {
      if (cancelled) return;
      resumeAt.current = el.currentTime || resumeAt.current;
      hls?.stopLoad();
      apply({ type: 'fail', error });
    };

    const useHls = Hls.isSupported();
    const native = !useHls && el.canPlayType(NATIVE_HLS) !== '';
    if (!useHls && !native) {
      apply({ type: 'unsupported' });
      return;
    }

    const grants = new GrantManager(
      { getGrant: (options) => sourceRef.current.getGrant(options) },
      { native },
    );
    manager = grants;

    const onVisible = () => {
      if (document.visibilityState === 'visible') grants.refreshIfDue();
    };
    document.addEventListener('visibilitychange', onVisible);

    grants.start().then(
      (grant) => {
        if (cancelled) return;
        const url = `${grant.base}master.m3u8`;
        const start = resumeAt.current;

        if (native) {
          // Native HLS: the long grant is in the address, so this one is visible to the browser's own player.
          el.src = url;
          el.addEventListener(
            'loadedmetadata',
            () => {
              if (start > 0) el.currentTime = start;
              if (!cancelled) apply({ type: 'manifest', levels: [] });
            },
            { once: true },
          );
          el.addEventListener('error', () => fail('media'), { once: true });
          return;
        }

        hls = new Hls({
          loader: createGrantLoader(grants, Hls.DefaultConfig.loader),
          // The resume position is applied by `place` below, after the segments it needs
          // have finished loading. `startPosition` seeks in the same turn as the next request.
          startPosition: -1,
          capLevelToPlayerSize: true,
        });
        const session = hls;
        hlsRef.current = session;
        let recovered = false;
        const inflight = new Set<string>();
        let placed = start <= 0;
        let directed = false;
        const ranges = () => {
          const buffered: Array<[number, number]> = [];
          for (let i = 0; i < el.buffered.length; i++)
            buffered.push([el.buffered.start(i) ?? 0, el.buffered.end(i) ?? 0]);
          return buffered;
        };
        const place = () => {
          if (cancelled || placed || start <= 0) return;
          const level = session.levels?.[session.loadLevel >= 0 ? session.loadLevel : 0];
          const action = resumeStep({
            startSeconds: start,
            readyState: el.readyState,
            seeking: el.seeking,
            inflight: inflight.size,
            buffered: ranges(),
            currentTime: el.currentTime,
            cancelled: resumeHold?.current.cancelled ?? false,
            directed,
            // A start inside this horizon is fetched from 0. Only a start past it needs
            // the idle playhead move; doing that earlier seeks onto a segment still in flight.
            forwardSeconds: forwardBufferSeconds(level?.bitrate ?? 0),
          });
          if (action === 'done') {
            placed = true;
            return;
          }
          if (action === 'wait') return;
          // `direct` and `seek` both assign currentTime while nothing is in flight.
          // Inside the buffered range that lands the playhead. Past the forward buffer
          // it is what makes hls.js request the later segment. A viewer seek sets
          // `resumeHold.cancelled` first, so this assignment is not repeated over theirs.
          if (action === 'direct') directed = true;
          else placed = true;
          el.currentTime = start;
        };
        const sn = (frag: { sn: number | 'initSegment' }) => String(frag.sn);
        hls.on(Hls.Events.FRAG_LOADING, (_e, data) => {
          inflight.add(sn(data.frag));
        });
        hls.on(Hls.Events.FRAG_LOADED, (_e, data) => {
          inflight.delete(sn(data.frag));
          place();
        });
        hls.on(Hls.Events.FRAG_BUFFERED, () => place());
        hls.on(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, (_e, data) => {
          inflight.delete(sn(data.frag));
          place();
        });
        el.addEventListener('loadedmetadata', place);
        el.addEventListener('progress', place);
        el.addEventListener('seeked', place);
        removePlace = () => {
          el.removeEventListener('loadedmetadata', place);
          el.removeEventListener('progress', place);
          el.removeEventListener('seeked', place);
        };
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          if (cancelled) return;
          const levels = data.levels.map((l: Level, index: number) => ({
            index,
            height: l.height,
            bitrate: l.bitrate,
          }));
          apply({ type: 'manifest', levels });
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          if (!cancelled) apply({ type: 'level', active: data.level });
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.frag) inflight.delete(sn(data.frag));
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            hls?.recoverMediaError();
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            fail(data.response?.code === 403 ? 'grant' : 'network');
          } else {
            fail('media');
          }
        });
        hls.attachMedia(el);
        hls.loadSource(url);
      },
      (err: unknown) => fail(classifyGrantError(err)),
    );

    return () => {
      cancelled = true;
      removePlace();
      document.removeEventListener('visibilitychange', onVisible);
      manager?.destroy();
      hls?.destroy();
      hlsRef.current = null;
      el.removeAttribute('src');
      el.load();
    };
  }, [video, attempt, sourceKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const setQuality = useCallback((index: number) => {
    const hls = hlsRef.current;
    if (!hls) return;
    const current = machineRef.current;
    const result = transitionPlayerEngine(current, { type: 'choose', chosen: index });
    const applied = applyTransition(current, result, playerLog);
    if (!result.ok) return;
    hls.nextLevel = index;
    machineRef.current = applied.state;
    setMachine(applied.state);
  }, []);

  return { ...toView(machine), retry, setQuality };
}
