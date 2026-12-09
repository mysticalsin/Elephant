import { animate, AnimatePresence, motion, useMotionValue } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';
import {
  computeTravelDirection,
  directionalSlideVariants,
  ERROR_SHAKE_KEYFRAMES,
  ERROR_SHAKE_TIMES,
  LUXURY_DURATIONS,
  LUXURY_EASE,
  LUXURY_ENTER_SCALE,
  LUXURY_ENTRANCE_ANIMATE,
  LUXURY_ENTRANCE_INITIAL,
  luxuryEnterTransition,
  prefersReducedMotion,
  projectFlickDelta,
  RUBBER_BAND_SPRING,
  rubberBandOffset,
  WEIGHTED_SPRING,
  type TravelDirection,
} from '@/lib/motion';

// ---------------------------------------------------------------------------
// Rule 1: Luxury Entrance (scale 0.97 + opacity 0 -> scale 1 + opacity 1)
// ---------------------------------------------------------------------------

export interface LuxuryEntranceProps {
  children: ReactNode;
  /** Organic non-uniform stagger index (20-40ms subtle variation). */
  index?: number;
  durationMs?: number;
  className?: string;
}

export function LuxuryEntrance({
  children,
  index = 0,
  durationMs = LUXURY_DURATIONS.enterMs,
  className,
}: LuxuryEntranceProps) {
  const reduced = prefersReducedMotion();
  return (
    <motion.div
      data-luxury-entrance="true"
      initial={reduced ? false : LUXURY_ENTRANCE_INITIAL}
      animate={LUXURY_ENTRANCE_ANIMATE}
      transition={reduced ? { duration: 0.01 } : luxuryEnterTransition(index, durationMs)}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Rule 3: Error Shake Field (0 -> -10 -> 10 -> -6 -> 6 -> -3 -> 0 over 360ms)
// ---------------------------------------------------------------------------

export interface ErrorShakeFieldProps {
  /** Increment this counter every time a validation or auth error fires. */
  shakeKey: number;
  invalid?: boolean;
  children: ReactNode;
  className?: string;
}

export function ErrorShakeField({
  shakeKey,
  invalid = false,
  children,
  className,
}: ErrorShakeFieldProps) {
  const reduced = prefersReducedMotion();
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (shakeKey <= 0 || reduced) return;
    setShaking(true);
    const timer = window.setTimeout(() => {
      setShaking(false);
    }, LUXURY_DURATIONS.shakeMs + 40);
    return () => window.clearTimeout(timer);
  }, [shakeKey, reduced]);

  return (
    <motion.div
      data-error-shake={shaking ? 'active' : 'idle'}
      data-invalid={invalid ? 'true' : 'false'}
      animate={
        shaking && !reduced
          ? { x: [...ERROR_SHAKE_KEYFRAMES] }
          : { x: 0 }
      }
      transition={{
        duration: LUXURY_DURATIONS.shakeMs / 1000,
        times: [...ERROR_SHAKE_TIMES],
        ease: [0.36, 0.07, 0.19, 0.97],
      }}
      className={cn(
        'rounded-[8px] transition-[box-shadow,border-color] duration-150',
        invalid && 'ring-2 ring-danger/25',
        className,
      )}
    >
      {children}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Rule 4: Directional Navigation (forward from right, back from left)
// ---------------------------------------------------------------------------

export function useDirectionalState<T>(orderedKeys: readonly T[], initialKey: T) {
  const [activeKey, setActiveKey] = useState<T>(initialKey);
  const [direction, setDirection] = useState<TravelDirection>(1);
  const prevRef = useRef<T>(initialKey);

  const select = useCallback(
    (nextKey: T) => {
      if (nextKey === prevRef.current) return;
      const travel = computeTravelDirection(orderedKeys, prevRef.current, nextKey);
      prevRef.current = nextKey;
      setDirection(travel);
      setActiveKey(nextKey);
    },
    [orderedKeys],
  );

  return { activeKey, direction, select } as const;
}

export interface DirectionalViewProps {
  viewKey: string;
  direction: TravelDirection;
  distancePx?: number;
  className?: string;
  children: ReactNode;
}

export function DirectionalView({
  viewKey,
  direction,
  distancePx = 28,
  className,
  children,
}: DirectionalViewProps) {
  const reduced = prefersReducedMotion();
  const variants = directionalSlideVariants(distancePx);

  return (
    <div
      data-directional-stage=""
      data-travel-direction={direction > 0 ? 'forward' : 'backward'}
      className={cn('relative overflow-x-clip', className)}
    >
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={viewKey}
          custom={direction}
          variants={variants}
          initial={reduced ? false : 'enter'}
          animate="center"
          exit={reduced ? { opacity: 0 } : 'exit'}
          transition={
            reduced
              ? { duration: 0.01 }
              : {
                  duration: LUXURY_DURATIONS.enterMs / 1000,
                  ease: LUXURY_EASE,
                }
          }
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rule 5: Smooth Height / Accordion / Expanding Content (height: auto)
// ---------------------------------------------------------------------------

export interface SmoothDisclosureProps {
  open: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}

/**
 * Animates height: auto smoothly using `interpolate-size: allow-keywords` where supported
 * plus a measured ResizeObserver height transition with luxury ease-out so expanding content
 * never snaps or clips.
 */
export function SmoothDisclosure({ open, children, className, id }: SmoothDisclosureProps) {
  const reduced = prefersReducedMotion();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [measuredHeight, setMeasuredHeight] = useState<number>(0);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.scrollHeight;
      if (Number.isFinite(next) && next >= 0) {
        setMeasuredHeight(next);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, children]);

  return (
    <motion.div
      id={id}
      data-smooth-disclosure={open ? 'open' : 'closed'}
      aria-hidden={!open}
      initial={false}
      animate={
        open
          ? {
              height: measuredHeight > 0 ? measuredHeight : 'auto',
              opacity: 1,
            }
          : {
              height: 0,
              opacity: 0,
            }
      }
      transition={
        reduced
          ? { duration: 0.01 }
          : {
              height: { duration: LUXURY_DURATIONS.enterMs / 1000, ease: LUXURY_EASE },
              opacity: { duration: 0.24, ease: LUXURY_EASE },
            }
      }
      className={cn('studio-disclosure overflow-hidden', !open && 'pointer-events-none', className)}
    >
      <motion.div
        ref={contentRef}
        initial={false}
        animate={
          open
            ? { scale: 1, opacity: 1 }
            : { scale: LUXURY_ENTER_SCALE, opacity: 0 }
        }
        transition={
          reduced
            ? { duration: 0.01 }
            : { duration: LUXURY_DURATIONS.enterFastMs / 1000, ease: LUXURY_EASE }
        }
        style={{ transformOrigin: 'top center' }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Rules 9 & 10: Flick Velocity Handoff + Overscroll Rubber-Band Resistance Rail
// ---------------------------------------------------------------------------

export interface PhysicsScrollRailProps {
  children: ReactNode;
  className?: string;
  listClassName?: string;
  ariaLabel?: string;
  scrollerRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Horizontal carousel/rail with:
 *   - Pointer drag-to-scroll + flick momentum handed off to a soft weighted spring (Rule 9)
 *   - Progressive hyperbolic rubber-band overscroll resistance past left/right edges
 *     using GPU transform translate3d + spring-back on release (Rule 10)
 */
export function PhysicsScrollRail({
  children,
  className,
  listClassName,
  ariaLabel,
  scrollerRef: externalRef,
}: PhysicsScrollRailProps) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = externalRef ?? internalRef;
  const overscrollX = useMotionValue(0);
  const [overscrollState, setOverscrollState] = useState<'idle' | 'pulling' | 'settling'>('idle');
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startScrollLeft: number;
    lastX: number;
    lastTime: number;
    velocityPxPerSec: number;
    moved: boolean;
    overscrollRaw: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startScrollLeft: 0,
    lastX: 0,
    lastTime: 0,
    velocityPxPerSec: 0,
    moved: false,
    overscrollRaw: 0,
  });

  const activeScrollAnimRef = useRef<{ stop: () => void } | null>(null);
  const activeRubberAnimRef = useRef<{ stop: () => void } | null>(null);

  const stopAnimations = useCallback(() => {
    activeScrollAnimRef.current?.stop();
    activeScrollAnimRef.current = null;
    activeRubberAnimRef.current?.stop();
    activeRubberAnimRef.current = null;
  }, []);

  useEffect(() => stopAnimations, [stopAnimations]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      // Never hijack typing or form controls, while allowing drag-flick directly on carousel cards
      if (target?.closest('input, textarea, select')) return;

      const el = scrollerRef.current;
      if (!el) return;

      stopAnimations();
      const now = performance.now();
      dragStateRef.current = {
        active: true,
        pointerId: event.pointerId,
        startX: event.clientX,
        startScrollLeft: el.scrollLeft,
        lastX: event.clientX,
        lastTime: now,
        velocityPxPerSec: 0,
        moved: false,
        overscrollRaw: 0,
      };
      setDragging(true);
    },
    [scrollerRef, stopAnimations],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragStateRef.current;
      const el = scrollerRef.current;
      if (!state.active || !el) return;

      const now = performance.now();
      const dxFromStart = event.clientX - state.startX;
      const dt = Math.max(1, now - state.lastTime);
      const stepDx = event.clientX - state.lastX;

      if (!state.moved && Math.abs(dxFromStart) > 6) {
        state.moved = true;
        try {
          el.setPointerCapture(event.pointerId);
        } catch {
          /* synthetic or detached pointer */
        }
      }

      if (!state.moved) return;

      const instVelocity = (stepDx / dt) * 1000;
      // Exponential smoothing avoids jittery release velocities
      state.velocityPxPerSec = state.velocityPxPerSec * 0.45 + instVelocity * 0.55;
      state.lastX = event.clientX;
      state.lastTime = now;

      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const desiredScroll = state.startScrollLeft - dxFromStart;

      if (desiredScroll < 0) {
        el.scrollLeft = 0;
        const pullPastLeft = -desiredScroll;
        state.overscrollRaw = pullPastLeft;
        const resisted = rubberBandOffset(pullPastLeft, Math.max(220, el.clientWidth * 0.45), 0.55);
        overscrollX.set(resisted);
        setOverscrollState('pulling');
      } else if (desiredScroll > maxScroll) {
        el.scrollLeft = maxScroll;
        const pullPastRight = maxScroll - desiredScroll; // negative
        state.overscrollRaw = pullPastRight;
        const resisted = rubberBandOffset(pullPastRight, Math.max(220, el.clientWidth * 0.45), 0.55);
        overscrollX.set(resisted);
        setOverscrollState('pulling');
      } else {
        el.scrollLeft = desiredScroll;
        state.overscrollRaw = 0;
        if (overscrollX.get() !== 0) {
          overscrollX.set(0);
          setOverscrollState('idle');
        }
      }
    },
    [overscrollX, scrollerRef],
  );

  const releaseDrag = useCallback(
    (event?: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragStateRef.current;
      const el = scrollerRef.current;
      if (!state.active) return;

      state.active = false;
      setDragging(false);

      if (event && el && state.pointerId !== null) {
        try {
          if (el.hasPointerCapture(state.pointerId)) {
            el.releasePointerCapture(state.pointerId);
          }
        } catch {
          /* ignore */
        }
      }

      const reduced = prefersReducedMotion();
      const currentOverscroll = overscrollX.get();

      // Rule 10: Spring back from boundary resistance with matching physics language
      if (Math.abs(currentOverscroll) > 0.25) {
        setOverscrollState('settling');
        if (reduced) {
          overscrollX.set(0);
          setOverscrollState('idle');
        } else {
          activeRubberAnimRef.current = animate(overscrollX, 0, {
            ...RUBBER_BAND_SPRING,
            velocity: state.velocityPxPerSec * 0.2,
            onComplete: () => setOverscrollState('idle'),
          });
        }
        return;
      }

      // Rule 9: Hand release velocity to a weighted spring that carries scroll momentum naturally
      if (!el || !state.moved || reduced) return;
      const flickDelta = projectFlickDelta(-state.velocityPxPerSec, 0.994);
      if (Math.abs(flickDelta) < 8) return;

      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const startScroll = el.scrollLeft;
      const targetScroll = Math.max(0, Math.min(maxScroll, startScroll + flickDelta));

      if (Math.abs(targetScroll - startScroll) < 2) {
        // Flicked directly into boundary: give subtle damped physical edge settle
        const edgePush = rubberBandOffset(
          Math.max(-90, Math.min(90, state.velocityPxPerSec * 0.04)),
          180,
          0.45,
        );
        if (Math.abs(edgePush) > 1) {
          setOverscrollState('settling');
          overscrollX.set(edgePush);
          activeRubberAnimRef.current = animate(overscrollX, 0, {
            ...RUBBER_BAND_SPRING,
            onComplete: () => setOverscrollState('idle'),
          });
        }
        return;
      }

      activeScrollAnimRef.current = animate(startScroll, targetScroll, {
        ...WEIGHTED_SPRING,
        velocity: -state.velocityPxPerSec,
        onUpdate: (latest) => {
          el.scrollLeft = latest;
        },
      });
    },
    [overscrollX, scrollerRef],
  );

  // Prevent accidental link click right after a drag gesture
  const handleClickCapture = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  return (
    <div
      data-physics-rail="true"
      data-overscroll-state={overscrollState}
      className={cn('relative min-w-0 overflow-hidden', className)}
    >
      <div
        ref={scrollerRef}
        role={ariaLabel ? 'region' : undefined}
        aria-label={ariaLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={releaseDrag}
        onPointerCancel={releaseDrag}
        onClickCapture={handleClickCapture}
        className={cn(
          'overflow-x-auto [scrollbar-width:thin]',
          dragging ? 'cursor-grabbing select-none' : 'cursor-grab',
        )}
      >
        <motion.div
          data-physics-track="true"
          style={{ x: overscrollX }}
          className={cn('flex w-max min-w-full', listClassName)}
        >
          {children}
        </motion.div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rules 1, 9 & 10: Physics Slide-Over Drawer (velocity dismiss + edge resistance)
// ---------------------------------------------------------------------------

export interface PhysicsDrawerProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
}

/**
 * Right-edge executive slide-over drawer featuring:
 *   - Rule 1: Enters from scale(0.97) + translateX + opacity 0 -> settled with weighted spring
 *   - Rule 9: Drag right to dismiss; release velocity hands off to spring trajectory
 *   - Rule 10: Dragging left past 0 applies progressive hyperbolic rubber-band resistance
 */
export function PhysicsDrawer({
  open,
  onClose,
  ariaLabel,
  children,
  className,
}: PhysicsDrawerProps) {
  const reduced = prefersReducedMotion();
  const dragX = useMotionValue(0);
  const [overscrollState, setOverscrollState] = useState<'idle' | 'pulling' | 'settling'>('idle');
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    lastX: number;
    lastTime: number;
    velocity: number;
  }>({
    active: false,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
  });

  useEffect(() => {
    if (!open) {
      dragX.set(0);
      setOverscrollState('idle');
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, dragX]);

  const onHandlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select')) return;

    dragRef.current = {
      active: true,
      startX: event.clientX,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocity: 0,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  const onHandlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (!state.active) return;

      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      const dx = event.clientX - state.startX;
      const stepDx = event.clientX - state.lastX;
      state.velocity = state.velocity * 0.4 + ((stepDx / dt) * 1000) * 0.6;
      state.lastX = event.clientX;
      state.lastTime = now;

      if (dx < 0) {
        // Rule 10: Pull past left boundary -> progressive rubber-band resistance
        const resisted = rubberBandOffset(dx, 260, 0.42);
        dragX.set(resisted);
        setOverscrollState('pulling');
      } else {
        dragX.set(dx);
        setOverscrollState('pulling');
      }
    },
    [dragX],
  );

  const onHandlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (!state.active) return;
      state.active = false;

      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* ignore */
      }

      const currentX = dragX.get();
      const shouldDismiss = currentX > 120 || (currentX > 24 && state.velocity > 420);

      if (shouldDismiss) {
        setOverscrollState('idle');
        onClose();
        return;
      }

      // Rule 9/10: Hand velocity back to soft weighted spring to settle cleanly at 0
      setOverscrollState('settling');
      if (reduced) {
        dragX.set(0);
        setOverscrollState('idle');
      } else {
        animate(dragX, 0, {
          ...RUBBER_BAND_SPRING,
          velocity: state.velocity * 0.35,
          onComplete: () => setOverscrollState('idle'),
        });
      }
    },
    [dragX, onClose, reduced],
  );

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="presentation"
          data-physics-drawer="true"
          data-overscroll-state={overscrollState}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.01 : 0.24, ease: LUXURY_EASE }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex justify-end bg-(--overlay) backdrop-blur-[2px]"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={onHandlePointerDown}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerUp}
            style={{ x: dragX }}
            initial={
              reduced
                ? false
                : { opacity: 0, scale: LUXURY_ENTER_SCALE, x: 36 }
            }
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={
              reduced
                ? { opacity: 0 }
                : { opacity: 0, scale: LUXURY_ENTER_SCALE, x: 40 }
            }
            transition={reduced ? { duration: 0.01 } : WEIGHTED_SPRING}
            className={cn(
              'relative flex h-full w-[min(560px,calc(100vw-20px))] flex-col overflow-hidden border-l border-border bg-card text-card-foreground shadow-pop',
              className,
            )}
          >
            {/* Subtle edge drag affordance strip */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1.5 z-10 flex items-center"
            >
              <span className="h-10 w-1 rounded-full bg-border-strong/70" />
            </div>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
