import { cleanup, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_KEY, ThemeProvider } from '@/lib/theme';
import { ThemeToggle } from './ThemeToggle';

function show(theme: 'light' | 'dark' | 'system') {
  cleanup();
  localStorage.setItem(THEME_KEY, theme);
  render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

describe('ThemeToggle name', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('names the icon button with the selected theme', () => {
    show('dark');
    expect(screen.getByRole('button', { name: 'Theme: dark' })).toBeInTheDocument();
    show('light');
    expect(screen.getByRole('button', { name: 'Theme: light' })).toBeInTheDocument();
    show('system');
    expect(screen.getByRole('button', { name: 'Theme: system' })).toBeInTheDocument();
  });
});
