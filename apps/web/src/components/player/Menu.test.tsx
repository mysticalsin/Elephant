import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Menu } from './Menu';

describe('Menu', () => {
  it('reports closed when it unmounts while open, so the controls can hide again', () => {
    const onOpenChange = vi.fn();
    const { unmount } = render(
      <Menu
        label="Speed"
        icon="speed"
        items={[{ key: '1', label: 'Normal', onSelect: () => {} }]}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Speed' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('does not report anything when it unmounts closed', () => {
    const onOpenChange = vi.fn();
    render(<Menu label="Speed" icon="speed" items={[]} onOpenChange={onOpenChange} />).unmount();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
