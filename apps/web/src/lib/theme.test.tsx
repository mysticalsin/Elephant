import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeProvider, useTheme } from './theme';

function Choose() {
  const { setTheme, resolved } = useTheme();
  return (
    <>
      <span>{resolved}</span>
      {(['light', 'dark', 'system'] as const).map((theme) => (
        <button key={theme} type="button" onClick={() => setTheme(theme)}>
          Use {theme}
        </button>
      ))}
    </>
  );
}

function scheme() {
  return document.documentElement.style.colorScheme;
}

afterEach(() => {
  document.documentElement.classList.remove('dark');
  document.documentElement.style.colorScheme = '';
});

describe('theme color scheme', () => {
  it('writes the scheme when the choice changes', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <Choose />
      </ThemeProvider>,
    );
    await waitFor(() => expect(scheme()).toBe('light'));
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Use dark' }));
    await waitFor(() => expect(scheme()).toBe('dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(screen.getByText('dark')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use light' }));
    await waitFor(() => expect(scheme()).toBe('light'));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('follows a system appearance change', async () => {
    let matches = false;
    let listener: (() => void) | undefined;
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        get matches() {
          return query === '(prefers-color-scheme: dark)' ? matches : false;
        },
        media: query,
        onchange: null,
        addEventListener: (_type: string, fn: EventListener) => {
          listener = () => fn(new Event('change'));
        },
        removeEventListener: () => {
          listener = undefined;
        },
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;

    try {
      const user = userEvent.setup();
      render(
        <ThemeProvider>
          <Choose />
        </ThemeProvider>,
      );
      await waitFor(() => expect(scheme()).toBe('light'));
      await user.click(screen.getByRole('button', { name: 'Use system' }));
      await waitFor(() => expect(scheme()).toBe('light'));

      matches = true;
      listener?.();
      await waitFor(() => expect(scheme()).toBe('dark'));
      expect(document.documentElement.classList.contains('dark')).toBe(true);

      matches = false;
      listener?.();
      await waitFor(() => expect(scheme()).toBe('light'));
      expect(document.documentElement.classList.contains('dark')).toBe(false);
    } finally {
      window.matchMedia = original;
    }
  });
});
