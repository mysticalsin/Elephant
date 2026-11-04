import Hls, { type Level } from 'hls.js';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '@/lib/api';
import { GrantManager, createGrantLoader, type GrantSource } from './grant-loader';

export type PlayerErrorKind = 'network' | 'grant' | 'unavailable' | 'media' | 'unsupported';

export interface QualityLevel {
  /** Index into hls.js's level list. */
  index: number;
  height: number;
  bitrate: number;
}

export interface EngineState {
  phase: 'loading' | 'ready' | 'error';
  error: PlayerErrorKind | null;
  levels: QualityLevel[];
  /** The level the viewer chose; -1 is Auto. */
  chosen: number;
  /** The level playing now. */
  active: number;
}

const INITIAL: EngineState = {
  phase: 'loading',
  error: null,
  levels: [],
  chosen: -1,
  active: -1,
};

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
) {
  const [state, setState] = useState<EngineState>(INITIAL);
  const [attempt, setAttempt] = useState(0);
  const hlsRef = useRef<Hls | null>(null);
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
    let cancelled = false;
    let manager: GrantManager | null = null;
    let hls: Hls | null = null;
    setState(INITIAL);

    const fail = (error: PlayerErrorKind) => {
      if (cancelled) return;
      resumeAt.current = el.currentTime || resumeAt.current;
      hls?.stopLoad();
      setState((s) => ({ ...s, phase: 'error', error }));
    };

    const useHls = Hls.isSupported();
    const native = !useHls && el.canPlayType(NATIVE_HLS) !== '';
    if (!useHls && !native) {
      setState({ ...INITIAL, phase: 'error', error: 'unsupported' });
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
              if (!cancelled) setState((s) => ({ ...s, phase: 'ready' }));
            },
            { once: true },
          );
          el.addEventListener('error', () => fail('media'), { once: true });
          return;
        }

        hls = new Hls({
          loader: createGrantLoader(grants, Hls.DefaultConfig.loader),
          startPosition: start > 0 ? start : -1,
          capLevelToPlayerSize: true,
        });
        hlsRef.current = hls;
        let recovered = false;
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          if (cancelled) return;
          const levels = data.levels.map((l: Level, index: number) => ({
            index,
            height: l.height,
            bitrate: l.bitrate,
          }));
          setState((s) => ({ ...s, phase: 'ready', levels }));
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          if (!cancelled) setState((s) => ({ ...s, active: data.level }));
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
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
    hls.nextLevel = index;
    setState((s) => ({ ...s, chosen: index }));
  }, []);

  return { ...state, retry, setQuality };
}
