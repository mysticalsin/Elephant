import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatDate } from '@/lib/format';
import { customDateBounds, endOfDay, extendOptions } from '@/lib/shares';
import { ExtendMenu } from './ShareActions';

const DAY = 86_400_000;

function describedBy(input: HTMLElement): HTMLElement[] {
  const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => {
    const node = document.getElementById(id);
    expect(node, `aria-describedby target #${id}`).not.toBeNull();
    return node as HTMLElement;
  });
}

function renderMenu(expiresAt: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ExtendMenu shareId="s1" expiresAt={expiresAt} />
    </QueryClientProvider>,
  );
}

describe('extend expiry date hint', () => {
  it('describes the date with the real first day, not tomorrow', async () => {
    const user = userEvent.setup();
    const expiresAt = Date.now() + 30 * DAY;
    const { minDate, maxDate } = extendOptions(expiresAt);
    const tomorrow = customDateBounds().min;
    expect(minDate > tomorrow).toBe(true);
    const first = formatDate(endOfDay(minDate) ?? 0);
    const last = formatDate(endOfDay(maxDate) ?? 0);

    renderMenu(expiresAt);
    await user.click(screen.getByRole('button', { name: 'Extend' }));
    await user.click(screen.getByRole('menuitem', { name: /Pick a date/ }));
    const input = screen.getByLabelText('Expiry date');

    const open = describedBy(input)
      .map((node) => node.textContent ?? '')
      .join(' ');
    expect(open).toContain('The link works until the end of that day.');
    expect(open).toContain(`Choose from ${first} up to ${last}.`);
    expect(open).not.toMatch(/tomorrow/);

    fireEvent.change(input, { target: { value: tomorrow } });

    const wrong = describedBy(input);
    const wrongText = wrong.map((node) => node.textContent ?? '').join(' ');
    expect(wrongText).toContain(`Choose from ${first} up to ${last}.`);
    expect(wrongText).not.toMatch(/tomorrow/);
    expect(wrong.some((node) => node.getAttribute('role') === 'alert')).toBe(true);
    expect(wrong.find((node) => node.getAttribute('role') === 'alert')?.textContent).toContain(
      first,
    );

    fireEvent.change(input, { target: { value: minDate } });
    const chosen = describedBy(input)
      .map((node) => node.textContent ?? '')
      .join(' ');
    expect(chosen).toContain(`The link works until the end of ${first}.`);
    expect(chosen).not.toMatch(/tomorrow/);
  });
});
