/*
 * Drop-in replacement for `react-remove-scroll`, which Radix Dialog, DropdownMenu and Select use to lock
 * page scrolling while they are open. The original injects a <style> element at runtime, and Vision's CSP
 * (style-src 'self', no inline style elements) blocks it: every open logged a violation and the lock never applied.
 * This version locks scrolling with a class on <html> (see globals.css) and renders the same wrapper element.
 * Wired in through the `react-remove-scroll` alias in vite.config.ts; only Radix imports that package.
 */
import { createElement, forwardRef, useEffect, type ElementType, type ReactNode } from 'react';

const LOCK_CLASS = 'vx-scroll-locked';
let locks = 0;

function lock() {
  if (locks++ === 0) document.documentElement.classList.add(LOCK_CLASS);
}

function unlock() {
  if (--locks === 0) document.documentElement.classList.remove(LOCK_CLASS);
}

interface RemoveScrollProps {
  as?: ElementType;
  enabled?: boolean;
  children?: ReactNode;
  [prop: string]: unknown;
}

// Options of the original that mean nothing here and must not reach the DOM.
const IGNORED_OPTIONS = [
  'allowPinchZoom',
  'shards',
  'forwardProps',
  'inert',
  'noIsolation',
  'noRelative',
  'removeScrollBar',
  'gapMode',
] as const;

export const RemoveScroll = forwardRef<unknown, RemoveScrollProps>(function RemoveScroll(
  { as = 'div', enabled = true, children, ...rest },
  ref,
) {
  useEffect(() => {
    if (!enabled) return;
    lock();
    return unlock;
  }, [enabled]);
  for (const option of IGNORED_OPTIONS) delete rest[option];
  return createElement(as as ElementType<Record<string, unknown>>, { ...rest, ref, children });
});

export default RemoveScroll;
