import type { KeyboardEvent } from 'react';

const KEEPS_ARROWS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Moves a focusable overflow region. Arrow keys page the axis that overflows.
 * Home and End go to the start and end. Enter and Space are left to a link or summary.
 * A text field keeps its own arrow keys.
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
  let nextLeft = region.scrollLeft;
  let nextTop = region.scrollTop;
  switch (event.key) {
    case 'ArrowRight':
      if (maxX <= 0) return;
      nextLeft += pageX;
      break;
    case 'ArrowLeft':
      if (maxX <= 0) return;
      nextLeft -= pageX;
      break;
    case 'ArrowDown':
      if (maxY <= 0) return;
      nextTop += pageY;
      break;
    case 'ArrowUp':
      if (maxY <= 0) return;
      nextTop -= pageY;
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
  event.preventDefault();
  region.scrollLeft = Math.max(0, Math.min(maxX, nextLeft));
  region.scrollTop = Math.max(0, Math.min(maxY, nextTop));
}
