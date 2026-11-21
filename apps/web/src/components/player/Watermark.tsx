import {
  applyTransition,
  loadWatermarkState,
  transitionWatermark,
  type TransitionLog,
} from '@vision/core';
import { useEffect, useState } from 'react';

const watermarkLog: TransitionLog = (event, data) => {
  console.warn(event, data);
};

/** Where the mark sits, as top/left percentages of the player. Six spots, none under the control bar. */
export const WATERMARK_POSITIONS = [
  { top: 12, left: 8 },
  { top: 30, left: 58 },
  { top: 58, left: 14 },
  { top: 16, left: 40 },
  { top: 46, left: 66 },
  { top: 66, left: 42 },
] as const;
export const WATERMARK_MOVE_MS = 20_000;

/**
 * The viewer's email, faint over the picture. It moves between six spots unless reduced motion is requested, sits
 * inside the player's own container so it stays in fullscreen, and takes no clicks.
 */
export function Watermark({ text }: { text: string }) {
  const [mark, setMark] = useState(() => loadWatermarkState(0));
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        setMark((current) => {
          const next = applyTransition(
            current,
            transitionWatermark(current, { type: 'tick' }),
            watermarkLog,
          );
          return next.state;
        });
      }, WATERMARK_MOVE_MS);
    };
    const sync = () => {
      if (query.matches) stop();
      else start();
    };
    sync();
    query.addEventListener('change', sync);
    return () => {
      query.removeEventListener('change', sync);
      stop();
    };
  }, []);
  const pos = WATERMARK_POSITIONS[mark.at];
  if (!pos) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="watermark"
      data-position={mark.at}
      className="pointer-events-none absolute z-10 select-none truncate text-sm font-medium tracking-wide text-white opacity-40 sm:text-base"
      style={{
        top: `${pos.top}%`,
        left: `${pos.left}%`,
        maxWidth: `calc(${100 - pos.left}% - 0.5rem)`,
        // White with a dark halo: legible over a white frame and a black one, faint overall (opacity 0.4). Over white
        // only the halo shows, and only where it clears the glyph; the blurred layers alone fade too fast there, so
        // the tight 1px layer keeps the outline dark right at the stroke edge.
        textShadow: '0 0 1px rgb(0 0 0), 0 0 2px rgb(0 0 0 / 0.9), 0 0 6px rgb(0 0 0 / 0.7)',
      }}
    >
      {text}
    </div>
  );
}
