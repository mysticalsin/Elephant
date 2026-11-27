import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Backdrop } from '@/components/brand/Backdrop';

describe('wave image', () => {
  it('uses avif and webp at the intrinsic size instead of the png', () => {
    const { container } = render(<Backdrop>Synthetic page</Backdrop>);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/\.webp(\?|$)/);
    expect(img?.getAttribute('width')).toBe('1324');
    expect(img?.getAttribute('height')).toBe('922');
    expect(container.querySelector('source[type="image/avif"]')?.getAttribute('srcset')).toMatch(
      /\.avif(\?|$)/,
    );
    expect(container.querySelector('source[type="image/webp"]')?.getAttribute('srcset')).toMatch(
      /\.webp(\?|$)/,
    );
    expect(container.querySelector('img[src="/brand/wave.png"]')).toBeNull();
  });
});
