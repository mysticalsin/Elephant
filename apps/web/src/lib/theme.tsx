import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type AccentTheme = 'forest' | 'graphite' | 'teal' | 'slate';
export type DensityMode = 'comfortable' | 'compact';

export const THEME_KEY = 'vision-theme';
export const ACCENT_KEY = 'elephant-accent';
export const DENSITY_KEY = 'elephant-density';
export const THEME_SWITCHING_CLASS = 'theme-switching';

function readStored(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    /* storage blocked: follow the system */
  }
  return 'system';
}

function readStoredAccent(): AccentTheme {
  try {
    const value = localStorage.getItem(ACCENT_KEY);
    if (value === 'forest' || value === 'graphite' || value === 'teal' || value === 'slate') {
      return value;
    }
  } catch {
    /* storage blocked: keep default Rain Forest */
  }
  return 'forest';
}

function readStoredDensity(): DensityMode {
  try {
    const value = localStorage.getItem(DENSITY_KEY);
    if (value === 'comfortable' || value === 'compact') return value;
  } catch {
    /* storage blocked: keep comfortable default */
  }
  return 'comfortable';
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts for this page view only */
  }
}

const systemQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

/**
 * Rule 7 (Theme / Mode switching):
 * Temporarily disables all CSS transitions across the document via `.theme-switching`,
 * flushes style computation so the new palette paints instantaneously without staggered
 * cross-fade lag, and re-enables transitions cleanly after paint completes.
 */
let themeSwitchGeneration = 0;

export function runWithInstantThemeSwitch<T>(applyChange: () => T): T {
  if (typeof document === 'undefined') {
    return applyChange();
  }

  const root = document.documentElement;
  themeSwitchGeneration += 1;
  const currentGen = themeSwitchGeneration;

  root.classList.add(THEME_SWITCHING_CLASS);
  let result: T;
  try {
    result = applyChange();
    // Force style recalc so every surface snaps atomically while transitions are disabled.
    void window.getComputedStyle(root).color;
  } catch (err) {
    root.classList.remove(THEME_SWITCHING_CLASS);
    throw err;
  }

  const release = () => {
    if (themeSwitchGeneration === currentGen) {
      root.classList.remove(THEME_SWITCHING_CLASS);
    }
  };

  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(release);
    });
  } else {
    setTimeout(release, 0);
  }

  return result;
}

function applyTheme(theme: Theme, instant: boolean): boolean {
  const apply = () => {
    const dark = theme === 'dark' || (theme === 'system' && systemQuery().matches);
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    // theme-init.js sets this inline so the first paint is not "normal".
    // An inline value beats `html.dark`, so a later choice has to write it too.
    root.style.colorScheme = dark ? 'dark' : 'light';
    return dark;
  };
  return instant ? runWithInstantThemeSwitch(apply) : apply();
}

function applyAccent(accent: AccentTheme, instant: boolean): void {
  const apply = () => {
    document.documentElement.dataset.accent = accent;
  };
  if (instant) {
    runWithInstantThemeSwitch(apply);
  } else {
    apply();
  }
}

function applyDensity(density: DensityMode, instant: boolean): void {
  const apply = () => {
    document.documentElement.dataset.density = density;
  };
  if (instant) {
    runWithInstantThemeSwitch(apply);
  } else {
    apply();
  }
}

interface ThemeContextValue {
  theme: Theme;
  resolved: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  accent: AccentTheme;
  setAccent: (accent: AccentTheme) => void;
  density: DensityMode;
  setDensity: (density: DensityMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStored);
  const [accent, setAccentState] = useState<AccentTheme>(readStoredAccent);
  const [density, setDensityState] = useState<DensityMode>(readStoredDensity);
  const [resolved, setResolved] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );
  const mountedThemeRef = useRef(false);
  const mountedAccentRef = useRef(false);
  const mountedDensityRef = useRef(false);

  useEffect(() => {
    const instant = mountedThemeRef.current;
    mountedThemeRef.current = true;
    setResolved(applyTheme(theme, instant) ? 'dark' : 'light');
    if (theme !== 'system') return;
    const query = systemQuery();
    const onChange = () => setResolved(applyTheme('system', true) ? 'dark' : 'light');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [theme]);

  useEffect(() => {
    const instant = mountedAccentRef.current;
    mountedAccentRef.current = true;
    applyAccent(accent, instant);
  }, [accent]);

  useEffect(() => {
    const instant = mountedDensityRef.current;
    mountedDensityRef.current = true;
    applyDensity(density, instant);
  }, [density]);

  const setTheme = useCallback((next: Theme) => {
    writeStored(THEME_KEY, next);
    setThemeState(next);
  }, []);

  const setAccent = useCallback((next: AccentTheme) => {
    writeStored(ACCENT_KEY, next);
    setAccentState(next);
  }, []);

  const setDensity = useCallback((next: DensityMode) => {
    writeStored(DENSITY_KEY, next);
    setDensityState(next);
  }, []);

  const value = useMemo(
    () => ({ theme, resolved, setTheme, accent, setAccent, density, setDensity }),
    [theme, resolved, setTheme, accent, setAccent, density, setDensity],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme needs a ThemeProvider');
  return ctx;
}
