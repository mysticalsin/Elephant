import { motion } from 'motion/react';
import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import {
  LUXURY_DURATIONS,
  LUXURY_EASE,
  LUXURY_ENTER_SCALE,
  prefersReducedMotion,
} from '@/lib/motion';

/**
 * Rule 8 (Tooltips & delayed feedback):
 * - First tooltip delays 240ms (within 200-300ms).
 * - Once any tooltip is open, subsequent tooltips appear instantly (0ms delay).
 * - Warm state stays active for 450ms after closing so scanning across a toolbar feels effortless.
 */
interface TooltipWarmController {
  readonly initialDelayMs: number;
  readonly warmWindowMs: number;
  isWarm: () => boolean;
  markOpened: (id: string) => void;
  markClosed: (id: string) => void;
  subscribeActive: (listener: (activeId: string | null) => void) => () => void;
  reset: () => void;
}

function createTooltipWarmController(
  initialDelayMs: number = LUXURY_DURATIONS.tooltipInitialDelayMs,
  warmWindowMs: number = LUXURY_DURATIONS.tooltipWarmWindowMs,
): TooltipWarmController {
  let activeId: string | null = null;
  let warm = false;
  let coolTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(id: string | null) => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener(activeId);
    }
  };

  return {
    initialDelayMs,
    warmWindowMs,
    isWarm: () => warm || activeId !== null,
    markOpened(id: string) {
      if (coolTimer !== null) {
        clearTimeout(coolTimer);
        coolTimer = null;
      }
      activeId = id;
      warm = true;
      emit();
    },
    markClosed(id: string) {
      if (activeId !== id) return;
      activeId = null;
      emit();
      if (coolTimer !== null) clearTimeout(coolTimer);
      coolTimer = setTimeout(() => {
        if (activeId === null) {
          warm = false;
        }
        coolTimer = null;
      }, warmWindowMs);
    },
    subscribeActive(listener: (id: string | null) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      if (coolTimer !== null) {
        clearTimeout(coolTimer);
        coolTimer = null;
      }
      activeId = null;
      warm = false;
      emit();
    },
  };
}

const defaultController = createTooltipWarmController();
const TooltipWarmContext = createContext<TooltipWarmController>(defaultController);

/** Resets module-level tooltip warm state between isolated unit tests. */
export function resetTooltipWarmState(): void {
  defaultController.reset();
}

export interface StudioTooltipProviderProps {
  children: ReactNode;
  initialDelayMs?: number;
  warmWindowMs?: number;
}

export function StudioTooltipProvider({
  children,
  initialDelayMs = LUXURY_DURATIONS.tooltipInitialDelayMs,
  warmWindowMs = LUXURY_DURATIONS.tooltipWarmWindowMs,
}: StudioTooltipProviderProps) {
  const controllerRef = useRef<TooltipWarmController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createTooltipWarmController(initialDelayMs, warmWindowMs);
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.reset();
    };
  }, []);

  return (
    <TooltipWarmContext.Provider value={controllerRef.current}>
      {children}
    </TooltipWarmContext.Provider>
  );
}

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface StudioTooltipProps {
  content: ReactNode;
  shortcut?: string | readonly string[];
  side?: TooltipSide;
  sideOffset?: number;
  disabled?: boolean;
  className?: string;
  children: ReactElement<Record<string, unknown>>;
}

interface FloatingCoords {
  readonly x: number;
  readonly y: number;
  readonly side: TooltipSide;
}

function computeCoords(
  anchor: DOMRect,
  tipWidth: number,
  tipHeight: number,
  preferredSide: TooltipSide,
  offset: number,
): FloatingCoords {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const pad = 8;

  let side = preferredSide;
  if (side === 'top' && anchor.top - tipHeight - offset < pad) side = 'bottom';
  if (side === 'bottom' && anchor.bottom + tipHeight + offset > vh - pad) side = 'top';
  if (side === 'left' && anchor.left - tipWidth - offset < pad) side = 'right';
  if (side === 'right' && anchor.right + tipWidth + offset > vw - pad) side = 'left';

  let x = anchor.left + anchor.width / 2 - tipWidth / 2;
  let y = anchor.top - tipHeight - offset;

  if (side === 'bottom') {
    y = anchor.bottom + offset;
  } else if (side === 'left') {
    x = anchor.left - tipWidth - offset;
    y = anchor.top + anchor.height / 2 - tipHeight / 2;
  } else if (side === 'right') {
    x = anchor.right + offset;
    y = anchor.top + anchor.height / 2 - tipHeight / 2;
  }

  return {
    x: Math.max(pad, Math.min(vw - tipWidth - pad, Math.round(x))),
    y: Math.max(pad, Math.min(vh - tipHeight - pad, Math.round(y))),
    side,
  };
}

export function StudioTooltip({
  content,
  shortcut,
  side = 'top',
  sideOffset = 7,
  disabled = false,
  className,
  children,
}: StudioTooltipProps) {
  const controller = useContext(TooltipWarmContext);
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [openedInstant, setOpenedInstant] = useState(false);
  const [coords, setCoords] = useState<FloatingCoords | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const closeTooltip = useCallback(() => {
    clearPendingTimer();
    setOpen((prev) => {
      if (prev) controller.markClosed(tooltipId);
      return false;
    });
  }, [clearPendingTimer, controller, tooltipId]);

  const scheduleOpen = useCallback(() => {
    if (disabled || !content) return;
    clearPendingTimer();
    const warmNow = controller.isWarm();
    const delay = warmNow ? 0 : controller.initialDelayMs;

    if (delay === 0) {
      setOpenedInstant(true);
      controller.markOpened(tooltipId);
      setOpen(true);
      return;
    }

    setOpenedInstant(false);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      controller.markOpened(tooltipId);
      setOpen(true);
    }, delay);
  }, [clearPendingTimer, content, controller, disabled, tooltipId]);

  // Ensure only one tooltip stays visible at a time when rapidly scrubbing across controls.
  useEffect(() => {
    return controller.subscribeActive((activeId) => {
      if (activeId !== null && activeId !== tooltipId) {
        clearPendingTimer();
        setOpen(false);
      }
    });
  }, [clearPendingTimer, controller, tooltipId]);

  useEffect(() => {
    return () => {
      clearPendingTimer();
      controller.markClosed(tooltipId);
    };
  }, [clearPendingTimer, controller, tooltipId]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const anchor = triggerRef.current.getBoundingClientRect();
    const tipRect = tipRef.current?.getBoundingClientRect();
    const tipW = tipRect?.width || 160;
    const tipH = tipRect?.height || 28;
    setCoords(computeCoords(anchor, tipW, tipH, side, sideOffset));
  }, [open, side, sideOffset, content]);

  if (!isValidElement(children)) {
    return children;
  }

  const childProps = children.props as Record<string, unknown>;
  const existingPointerEnter = childProps.onPointerEnter as
    | ((e: PointerEvent<HTMLElement>) => void)
    | undefined;
  const existingPointerLeave = childProps.onPointerLeave as
    | ((e: PointerEvent<HTMLElement>) => void)
    | undefined;
  const existingPointerDown = childProps.onPointerDown as
    | ((e: PointerEvent<HTMLElement>) => void)
    | undefined;
  const existingFocus = childProps.onFocus as ((e: FocusEvent<HTMLElement>) => void) | undefined;
  const existingBlur = childProps.onBlur as ((e: FocusEvent<HTMLElement>) => void) | undefined;

  const trigger = cloneElement(children, {
    'aria-describedby': open ? tooltipId : childProps['aria-describedby'],
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      triggerRef.current = e.currentTarget;
      scheduleOpen();
      existingPointerEnter?.(e);
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      closeTooltip();
      existingPointerLeave?.(e);
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      closeTooltip();
      existingPointerDown?.(e);
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      triggerRef.current = e.currentTarget;
      scheduleOpen();
      existingFocus?.(e);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      closeTooltip();
      existingBlur?.(e);
    },
  });

  const reduced = prefersReducedMotion();
  const shortcutKeys = Array.isArray(shortcut)
    ? shortcut
    : typeof shortcut === 'string' && shortcut.length > 0
      ? [shortcut]
      : [];

  const enterOffsetY =
    coords?.side === 'top' ? 3 : coords?.side === 'bottom' ? -3 : 0;
  const enterOffsetX =
    coords?.side === 'left' ? 3 : coords?.side === 'right' ? -3 : 0;

  const portal =
    typeof document !== 'undefined' && open
      ? createPortal(
          <motion.div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            data-tooltip-warm={openedInstant ? 'instant' : 'delayed'}
            initial={
              reduced
                ? { opacity: 1 }
                : {
                    opacity: 0,
                    scale: LUXURY_ENTER_SCALE,
                    x: enterOffsetX,
                    y: enterOffsetY,
                  }
            }
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            transition={{
              duration: reduced ? 0.01 : openedInstant ? 0.14 : 0.28,
              ease: LUXURY_EASE,
            }}
            style={{
              position: 'fixed',
              left: coords ? `${coords.x}px` : '-9999px',
              top: coords ? `${coords.y}px` : '-9999px',
            }}
            className={cn(
              'pointer-events-none z-[90] inline-flex max-w-[280px] items-center gap-2 rounded-[7px] border border-border-strong bg-averse px-2.5 py-1.5 text-[11.5px] font-medium leading-snug text-white shadow-pop dark:border-[#3f3e3a] dark:bg-[#272725] dark:text-[#f5f3ee]',
              className,
            )}
          >
            <span className="whitespace-normal">{content}</span>
            {shortcutKeys.length > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-0.5">
                {shortcutKeys.map((key) => (
                  <kbd
                    key={key}
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] border border-white/20 bg-white/10 px-1 font-mono text-[9.5px] font-medium leading-none text-white/90"
                  >
                    {key}
                  </kbd>
                ))}
              </span>
            ) : null}
          </motion.div>,
          document.body,
        )
      : null;

  return (
    <>
      {trigger}
      {portal}
    </>
  );
}
