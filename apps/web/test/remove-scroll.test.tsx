import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RemoveScroll } from '@/lib/remove-scroll';

const locked = () => document.documentElement.classList.contains('vx-scroll-locked');

describe('RemoveScroll shim (CSP-safe scroll lock)', () => {
  it('locks page scrolling while mounted and releases on unmount, without any <style> element', () => {
    const styles = document.querySelectorAll('style').length;
    const { unmount } = render(<RemoveScroll>content</RemoveScroll>);
    expect(locked()).toBe(true);
    expect(document.querySelectorAll('style')).toHaveLength(styles);
    unmount();
    expect(locked()).toBe(false);
  });

  it('keeps the lock until the last of several open layers closes', () => {
    const a = render(<RemoveScroll>a</RemoveScroll>);
    const b = render(<RemoveScroll>b</RemoveScroll>);
    a.unmount();
    expect(locked()).toBe(true);
    b.unmount();
    expect(locked()).toBe(false);
  });

  it('does not lock when disabled', () => {
    render(<RemoveScroll enabled={false}>x</RemoveScroll>);
    expect(locked()).toBe(false);
  });

  it('renders the requested element and keeps its own props, dropping the original-only options', () => {
    const { container } = render(
      <RemoveScroll as="section" className="layer" allowPinchZoom shards={[]} data-testid="layer">
        x
      </RemoveScroll>,
    );
    const el = container.firstElementChild as HTMLElement;
    expect(el.tagName).toBe('SECTION');
    expect(el).toHaveClass('layer');
    expect(el).not.toHaveAttribute('allowpinchzoom');
    expect(el).not.toHaveAttribute('shards');
  });
});
