import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SliderProps {
  label: string;
  value: number;
  max: number;
  /** Arrow keys move by this much. */
  step: number;
  /** Page Up and Page Down move by this much. */
  bigStep?: number;
  /** Read out by screen readers instead of the bare number, e.g. `1:05 of 3:20`. */
  valueText: string;
  /** Keys that also work, besides the left and right arrows. Up and down bubble to the player (volume). */
  verticalKeys?: boolean;
  /** Apply the value while dragging (volume) instead of once on release (seeking). */
  live?: boolean;
  onCommit: (value: number) => void;
  /** Called while dragging or hovering, with the value under the pointer (null when it leaves). */
  onPreview?: (value: number | null) => void;
  className?: string;
  /** Track decorations (buffered, ticks): `ratio` is the shown position, 0 to 1. */
  children?: (state: { ratio: number; hover: number | null }) => ReactNode;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * An accessible slider (role="slider") for the seek bar and the volume. Pointer: click or drag. Keyboard: arrows
 * by `step`, Page Up/Down by `bigStep`, Home and End. Keys it does not use bubble up to the player's shortcuts.
 */
export function Slider({
  label,
  value,
  max,
  step,
  bigStep,
  valueText,
  verticalKeys = false,
  live = false,
  onCommit,
  onPreview,
  className,
  children,
}: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const ratioAt = (e: PointerEvent) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return clamp((e.clientX - rect.left) / rect.width, 0, 1);
  };
  const shown = drag ?? (max > 0 ? clamp(value / max, 0, 1) : 0);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
        next = value + step;
        break;
      case 'ArrowLeft':
        next = value - step;
        break;
      case 'ArrowUp':
        if (verticalKeys) next = value + step;
        break;
      case 'ArrowDown':
        if (verticalKeys) next = value - step;
        break;
      case 'PageUp':
        next = value + (bigStep ?? step * 2);
        break;
      case 'PageDown':
        next = value - (bigStep ?? step * 2);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = max;
        break;
    }
    if (next === null) return;
    e.preventDefault();
    onCommit(clamp(next, 0, max));
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(max * 100) / 100}
      aria-valuenow={Math.round(value * 100) / 100}
      aria-valuetext={valueText}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = ratioAt(e);
        setDrag(r);
        if (live) onCommit(r * max);
      }}
      onPointerMove={(e) => {
        const r = ratioAt(e);
        setHover(r);
        onPreview?.(r * max);
        if (drag !== null) {
          setDrag(r);
          if (live) onCommit(r * max);
        }
      }}
      onPointerUp={(e) => {
        if (drag === null) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        if (!live) onCommit(ratioAt(e) * max);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerLeave={() => {
        setHover(null);
        onPreview?.(null);
      }}
      className={cn(
        'group/slider relative flex h-6 w-full cursor-pointer touch-none items-center outline-offset-4',
        className,
      )}
    >
      <div
        ref={track}
        className="relative h-1 w-full rounded-full bg-white/25 transition-[height] duration-150 ease-out group-hover/slider:h-1.5 group-focus-visible/slider:h-1.5 motion-reduce:transition-none"
      >
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 z-[1] rounded-full bg-purple-bright"
          style={{ width: `${shown * 100}%` }}
        />
        {children?.({ ratio: shown, hover })}
        <div
          aria-hidden="true"
          className="absolute top-1/2 z-[3] size-3.5 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow ring-2 ring-purple-bright transition-transform duration-150 group-hover/slider:scale-100 group-focus-visible/slider:scale-100 motion-reduce:transition-none"
          style={{
            left: `${shown * 100}%`,
            ...(drag !== null ? { transform: 'translate(-50%, -50%) scale(1)' } : {}),
          }}
        />
      </div>
    </div>
  );
}
