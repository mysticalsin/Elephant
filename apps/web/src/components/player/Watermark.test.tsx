import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATERMARK_MOVE_MS, WATERMARK_POSITIONS, Watermark } from './Watermark';

describe('Watermark', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the text, hidden from assistive technology and from the pointer', () => {
    render(<Watermark text="viewer@client.com" />);
    const mark = screen.getByTestId('watermark');
    expect(mark).toHaveTextContent('viewer@client.com');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark.className).toContain('pointer-events-none');
    // White text with a dark halo at 40% overall: readable on any frame (see the e2e pixel check).
    expect(mark.className).toContain('text-white');
    expect(mark.className).toContain('opacity-40');
    expect(mark.style.textShadow).toContain('rgb(0 0 0');
  });

  it('moves to the next of six positions every 20 s and wraps around', () => {
    expect(WATERMARK_POSITIONS).toHaveLength(6);
    render(<Watermark text="viewer@client.com" />);
    const mark = screen.getByTestId('watermark');
    const seen = [mark.dataset['position']];
    for (let i = 0; i < 6; i++) {
      act(() => void vi.advanceTimersByTime(WATERMARK_MOVE_MS - 1));
      expect(mark.dataset['position']).toBe(seen.at(-1));
      act(() => void vi.advanceTimersByTime(1));
      seen.push(mark.dataset['position']);
    }
    expect(seen).toEqual(['0', '1', '2', '3', '4', '5', '0']);
    expect(mark.style.top).toBe(`${WATERMARK_POSITIONS[0].top}%`);
  });
});
