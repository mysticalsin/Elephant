import type { KeyboardEvent } from 'react';

const KEEPS_ARROWS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** A short nudge. A full page slides a focused link or summary under the edge. */
const ARROW_STEP = 48;

/** Matches `:focus-visible` (2px outline + 2px offset) so the ring stays inside the scroller. */
const FOCUS_PAD = 4;

function visibleBox(region: HTMLElement) {
  const rect = region.getBoundingClientRect();
  return {
    left: rect.left + region.clientLeft + FOCUS_PAD,
    top: rect.top + region.clientTop + FOCUS_PAD,
    right: rect.left + region.clientLeft + region.clientWidth - FOCUS_PAD,
    bottom: rect.top + region.clientTop + region.clientHeight - FOCUS_PAD,
  };
}

/**
 * Pulls a proposed arrow nudge back so a focused control inside the region stays
 * fully on screen, including its focus ring. Page, Home, and End are not adjusted.
 */
function keepFocusedInView(
  region: HTMLElement,
  target: EventTarget | null,
  nextLeft: number,
  nextTop: number,
): { nextLeft: number; nextTop: number } {
  if (!(target instanceof HTMLElement) || target === region) return { nextLeft, nextTop };
  const box = visibleBox(region);
  const targetRect = target.getBoundingClientRect();
  const roomX = box.right - box.left;
  const roomY = box.bottom - box.top;
  if (roomX <= 0 || roomY <= 0) return { nextLeft, nextTop };
  let left = nextLeft;
  let top = nextTop;
  const deltaX = nextLeft - region.scrollLeft;
  const deltaY = nextTop - region.scrollTop;
  if (targetRect.width > 0 && targetRect.width <= roomX) {
    const visualLeft = targetRect.left - deltaX;
    const visualRight = targetRect.right - deltaX;
    if (visualLeft < box.left) left -= box.left - visualLeft;
    else if (visualRight > box.right) left += visualRight - box.right;
  }
  if (targetRect.height > 0 && targetRect.height <= roomY) {
    const visualTop = targetRect.top - deltaY;
    const visualBottom = targetRect.bottom - deltaY;
    if (visualTop < box.top) top -= box.top - visualTop;
    else if (visualBottom > box.bottom) top += visualBottom - box.bottom;
  }
  return { nextLeft: left, nextTop: top };
}

/**
 * Moves a focusable overflow region. Arrow keys nudge the axis that overflows,
 * and a focused link or summary stays fully in view. Page keys move a page on
 * that axis. Home and End go to the start and end. Enter and Space are left to
 * a link or summary. A text field keeps its own arrow keys.
 */
export function onScrollRegionKeyDown(event: KeyboardEvent<HTMLElement>) {
  const target = event.target;
  if (target instanceof HTMLElement) {
    if (target.isContentEditable) return;
    if (target !== event.currentTarget && KEEPS_ARROWS.has(target.tagName)) return;
  }
  const region = event.currentTarget;
  const maxX = Math.max(0, region.scrollWidth - region.clientWidth);
  const maxY = Math.max(0, region.scrollHeight - region.clientHeight);
  if (maxX <= 0 && maxY <= 0) return;
  const pageX = Math.max(region.clientWidth, 1);
  const pageY = Math.max(region.clientHeight, 1);
  const child = target instanceof HTMLElement && target !== region;
  const stepX = child ? Math.min(ARROW_STEP, pageX) : pageX;
  const stepY = child ? Math.min(ARROW_STEP, pageY) : pageY;
  let nextLeft = region.scrollLeft;
  let nextTop = region.scrollTop;
  let nudge = false;
  switch (event.key) {
    case 'ArrowRight':
      if (maxX <= 0) return;
      nextLeft += stepX;
      nudge = child;
      break;
    case 'ArrowLeft':
      if (maxX <= 0) return;
      nextLeft -= stepX;
      nudge = child;
      break;
    case 'ArrowDown':
      if (maxY <= 0) return;
      nextTop += stepY;
      nudge = child;
      break;
    case 'ArrowUp':
      if (maxY <= 0) return;
      nextTop -= stepY;
      nudge = child;
      break;
    case 'PageDown':
      if (maxY > 0) nextTop += pageY;
      else nextLeft += pageX;
      break;
    case 'PageUp':
      if (maxY > 0) nextTop -= pageY;
      else nextLeft -= pageX;
      break;
    case 'Home':
      nextLeft = 0;
      nextTop = 0;
      break;
    case 'End':
      nextLeft = maxX;
      nextTop = maxY;
      break;
    default:
      return;
  }
  nextLeft = Math.max(0, Math.min(maxX, nextLeft));
  nextTop = Math.max(0, Math.min(maxY, nextTop));
  if (nudge) {
    ({ nextLeft, nextTop } = keepFocusedInView(region, target, nextLeft, nextTop));
    nextLeft = Math.max(0, Math.min(maxX, nextLeft));
    nextTop = Math.max(0, Math.min(maxY, nextTop));
  }
  event.preventDefault();
  region.scrollLeft = nextLeft;
  region.scrollTop = nextTop;
}
