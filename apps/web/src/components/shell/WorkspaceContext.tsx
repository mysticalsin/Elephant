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
import { useLocation, useNavigate } from 'react-router';

export interface InspectorTarget {
  kind: string;
  id: string;
  label: string;
  href?: string | undefined;
}

export type PendingChord = 'g' | null;

export interface WorkspaceContextValue {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  splitRoute: string | null;
  setSplitRoute: (route: string | null) => void;
  openSplit: (route: string) => void;
  closeSplit: () => void;
  toggleSplit: (fallbackRoute?: string) => void;
  splitRatio: number;
  setSplitRatio: (ratio: number) => void;
  activePane: 'left' | 'right';
  setActivePane: (pane: 'left' | 'right') => void;
  focusMode: boolean;
  setFocusMode: (enabled: boolean) => void;
  toggleFocusMode: () => void;
  infoPanelOpen: boolean;
  setInfoPanelOpen: (open: boolean) => void;
  toggleInfoPanel: () => void;
  inspectorTarget: InspectorTarget | null;
  setInspectorTarget: (target: InspectorTarget | null) => void;
  inspectEntity: (target: InspectorTarget) => void;
  createOpen: boolean;
  setCreateOpen: (open: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  pendingChord: PendingChord;
  pinnedRoutes: string[];
  togglePinRoute: (route: string) => void;
  isPinned: (route: string) => boolean;
  openLmStudio: () => void;
}

export const PINNED_ROUTES_KEY = 'elephant-pinned-routes';
const CHORD_TIMEOUT_MS = 900;

export const GO_CHORD_ROUTES: Readonly<Record<string, string>> = {
  h: '/',
  m: '/chat',
  i: '/gtm/inbox',
  k: '/calendar',
  d: '/docs',
  t: '/tasks',
  o: '/gtm/outbound',
  c: '/gtm/crm',
  e: '/gtm/events',
  l: '/landings',
  a: '/gtm/agent',
  u: '/claude',
  s: '/sign',
  v: '/library',
};

export const SUPPORTED_SPLIT_ROUTES = [
  '/chat',
  '/gtm/crm',
  '/gtm/events',
  '/sign',
  '/landings',
  '/docs',
  '/tasks',
  '/calendar',
  '/gtm/inbox',
  '/gtm/outbound',
  '/gtm/agent',
  '/claude',
  '/gtm/skills',
  '/gtm/connections',
  '/library',
] as const;

export function normalizeSplitRoute(raw: string): string {
  const pathOnly = (raw.split(/[?#]/)[0] ?? raw).trim();
  if (pathOnly === '/gtm/crm' || pathOnly.startsWith('/gtm/crm/')) return '/gtm/crm';
  if (pathOnly === '/gtm/events' || pathOnly.startsWith('/gtm/events/')) return '/gtm/events';
  if (pathOnly === '/chat' || pathOnly.startsWith('/chat/')) return '/chat';
  if (pathOnly === '/docs' || pathOnly.startsWith('/docs/')) return '/docs';
  if (pathOnly === '/tasks' || pathOnly.startsWith('/tasks/')) return '/tasks';
  if (pathOnly === '/calendar' || pathOnly.startsWith('/calendar/')) return '/calendar';
  if (pathOnly === '/sign' || pathOnly.startsWith('/sign/')) return '/sign';
  if (pathOnly === '/landings' || pathOnly.startsWith('/landings/')) return '/landings';
  if (pathOnly === '/gtm/inbox' || pathOnly.startsWith('/gtm/inbox/')) return '/gtm/inbox';
  if (pathOnly === '/gtm/outbound' || pathOnly.startsWith('/gtm/outbound/')) return '/gtm/outbound';
  if (pathOnly === '/gtm/agent' || pathOnly.startsWith('/gtm/agent/')) return '/gtm/agent';
  if (pathOnly === '/claude' || pathOnly.startsWith('/claude/')) return '/claude';
  if (pathOnly === '/gtm/skills' || pathOnly.startsWith('/gtm/skills/')) return '/gtm/skills';
  if (pathOnly === '/gtm/connections' || pathOnly.startsWith('/gtm/connections/')) {
    return '/gtm/connections';
  }
  if (pathOnly === '/library' || pathOnly.startsWith('/library/')) return '/library';
  return '/chat';
}

function defaultCompanionFor(pathname: string): string {
  if (pathname.startsWith('/chat')) return '/gtm/crm';
  if (pathname.startsWith('/gtm/crm')) return '/chat';
  if (pathname.startsWith('/gtm/events')) return '/gtm/crm';
  if (pathname.startsWith('/docs')) return '/tasks';
  if (pathname.startsWith('/tasks')) return '/calendar';
  if (pathname.startsWith('/calendar')) return '/tasks';
  if (pathname.startsWith('/sign')) return '/gtm/crm';
  if (pathname.startsWith('/landings')) return '/library';
  if (pathname.startsWith('/claude')) return '/library';
  if (pathname.startsWith('/gtm/outbound')) return '/gtm/inbox';
  return '/chat';
}

function normalizePinRoute(raw: string): string {
  const pathOnly = (raw.split(/[?#]/)[0] ?? raw).trim();
  if (!pathOnly || pathOnly === '/') return '/';
  return pathOnly.replace(/\/+$/, '');
}

function readPinnedRoutes(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_ROUTES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string' || !item.startsWith('/')) continue;
      const normalized = normalizePinRoute(item);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
    return out;
  } catch {
    return [];
  }
}

function writePinnedRoutes(routes: readonly string[]): void {
  try {
    localStorage.setItem(PINNED_ROUTES_KEY, JSON.stringify(routes));
  } catch {
    /* storage blocked: pinned routes remain active for this session */
  }
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0.3, Math.min(0.7, value));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.closest('[contenteditable="true"]')) return true;
  return false;
}

function hasOpenModalDialog(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[role="dialog"][data-state="open"]'));
}

function dispatchOpenLmStudio() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('elephant:open-lm-studio'));
}

const FALLBACK_CONTEXT: WorkspaceContextValue = {
  sidebarOpen: true,
  setSidebarOpen: () => undefined,
  toggleSidebar: () => undefined,
  splitRoute: null,
  setSplitRoute: () => undefined,
  openSplit: () => undefined,
  closeSplit: () => undefined,
  toggleSplit: () => undefined,
  splitRatio: 0.5,
  setSplitRatio: () => undefined,
  activePane: 'left',
  setActivePane: () => undefined,
  focusMode: false,
  setFocusMode: () => undefined,
  toggleFocusMode: () => undefined,
  infoPanelOpen: false,
  setInfoPanelOpen: () => undefined,
  toggleInfoPanel: () => undefined,
  inspectorTarget: null,
  setInspectorTarget: () => undefined,
  inspectEntity: () => undefined,
  createOpen: false,
  setCreateOpen: () => undefined,
  paletteOpen: false,
  setPaletteOpen: () => undefined,
  shortcutsOpen: false,
  setShortcutsOpen: () => undefined,
  pendingChord: null,
  pinnedRoutes: [],
  togglePinRoute: () => undefined,
  isPinned: () => false,
  openLmStudio: dispatchOpenLmStudio,
};

const WorkspaceContext = createContext<WorkspaceContextValue>(FALLBACK_CONTEXT);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [splitRoute, setSplitRouteState] = useState<string | null>(null);
  const [splitRatio, setSplitRatioState] = useState(0.5);
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  const [focusMode, setFocusMode] = useState(false);
  const [infoPanelOpen, setInfoPanelOpen] = useState(false);
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pendingChord, setPendingChord] = useState<PendingChord>(null);
  const [pinnedRoutes, setPinnedRoutes] = useState<string[]>(readPinnedRoutes);

  const pendingChordRef = useRef<PendingChord>(null);
  const chordTimerRef = useRef<number | null>(null);

  const clearPendingChord = useCallback(() => {
    if (chordTimerRef.current !== null) {
      window.clearTimeout(chordTimerRef.current);
      chordTimerRef.current = null;
    }
    pendingChordRef.current = null;
    setPendingChord(null);
  }, []);

  const armGoChord = useCallback(() => {
    if (chordTimerRef.current !== null) {
      window.clearTimeout(chordTimerRef.current);
    }
    pendingChordRef.current = 'g';
    setPendingChord('g');
    chordTimerRef.current = window.setTimeout(() => {
      chordTimerRef.current = null;
      pendingChordRef.current = null;
      setPendingChord(null);
    }, CHORD_TIMEOUT_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (chordTimerRef.current !== null) {
        window.clearTimeout(chordTimerRef.current);
        chordTimerRef.current = null;
      }
    };
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  const setSplitRoute = useCallback((route: string | null) => {
    if (!route) {
      setSplitRouteState(null);
      setActivePane('left');
      return;
    }
    setSplitRouteState(normalizeSplitRoute(route));
  }, []);

  const openSplit = useCallback((route: string) => {
    setSplitRouteState(normalizeSplitRoute(route));
    setActivePane('right');
  }, []);

  const closeSplit = useCallback(() => {
    setSplitRouteState(null);
    setActivePane('left');
  }, []);

  const toggleSplit = useCallback(
    (fallbackRoute?: string) => {
      setSplitRouteState((prev) => {
        if (prev) {
          setActivePane('left');
          return null;
        }
        setActivePane('right');
        return normalizeSplitRoute(fallbackRoute ?? defaultCompanionFor(pathname));
      });
    },
    [pathname],
  );

  const setSplitRatio = useCallback((ratio: number) => {
    setSplitRatioState(clampRatio(ratio));
  }, []);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => !prev);
  }, []);

  const toggleInfoPanel = useCallback(() => {
    setInfoPanelOpen((prev) => !prev);
  }, []);

  const inspectEntity = useCallback((target: InspectorTarget) => {
    setInspectorTarget(target);
    setInfoPanelOpen(true);
  }, []);

  const togglePinRoute = useCallback((route: string) => {
    const normalized = normalizePinRoute(route);
    setPinnedRoutes((prev) => {
      const next = prev.includes(normalized)
        ? prev.filter((item) => item !== normalized)
        : [...prev, normalized];
      writePinnedRoutes(next);
      return next;
    });
  }, []);

  const isPinned = useCallback(
    (route: string) => pinnedRoutes.includes(normalizePinRoute(route)),
    [pinnedRoutes],
  );

  const openLmStudio = useCallback(() => {
    dispatchOpenLmStudio();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const keyLower = event.key.toLowerCase();

      // Cmd/Ctrl + K: Universal Command Palette
      if ((event.metaKey || event.ctrlKey) && !event.altKey && keyLower === 'k') {
        event.preventDefault();
        clearPendingChord();
        setCreateOpen(false);
        setShortcutsOpen(false);
        setPaletteOpen((prev) => !prev);
        return;
      }

      // Cmd/Ctrl + .: Toggle Sidebar
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === '.') {
        event.preventDefault();
        clearPendingChord();
        setSidebarOpen((prev) => !prev);
        return;
      }

      // Shift + Escape: Toggle Focus Mode
      if (event.shiftKey && event.key === 'Escape' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        clearPendingChord();
        setFocusMode((prev) => !prev);
        return;
      }

      // Bare single-key Elephant shortcuts ignore inputs and modifier chords
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      // Active G + key chord navigation
      if (pendingChordRef.current === 'g') {
        clearPendingChord();
        if (event.key === 'Escape') {
          return;
        }
        const destination = !event.shiftKey ? GO_CHORD_ROUTES[keyLower] : undefined;
        if (destination) {
          event.preventDefault();
          void navigate(destination);
        }
        return;
      }

      // ?: Toggle Keyboard Shortcuts Modal
      if (event.key === '?') {
        if (hasOpenModalDialog() && !shortcutsOpen) return;
        event.preventDefault();
        setCreateOpen(false);
        setPaletteOpen(false);
        setShortcutsOpen((prev) => !prev);
        return;
      }

      // G: Start navigation chord (900ms window)
      if (keyLower === 'g' && !event.shiftKey) {
        if (hasOpenModalDialog()) return;
        event.preventDefault();
        armGoChord();
        return;
      }

      if (keyLower === 'c' && !event.shiftKey) {
        if (hasOpenModalDialog() && !createOpen) return;
        event.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setCreateOpen((prev) => !prev);
        return;
      }

      if (event.key === '\\') {
        if (hasOpenModalDialog()) return;
        event.preventDefault();
        toggleSplit();
        return;
      }

      if (event.key === ']') {
        if (hasOpenModalDialog()) return;
        event.preventDefault();
        setInfoPanelOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [armGoChord, clearPendingChord, createOpen, navigate, shortcutsOpen, toggleSplit]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      sidebarOpen,
      setSidebarOpen,
      toggleSidebar,
      splitRoute,
      setSplitRoute,
      openSplit,
      closeSplit,
      toggleSplit,
      splitRatio,
      setSplitRatio,
      activePane,
      setActivePane,
      focusMode,
      setFocusMode,
      toggleFocusMode,
      infoPanelOpen,
      setInfoPanelOpen,
      toggleInfoPanel,
      inspectorTarget,
      setInspectorTarget,
      inspectEntity,
      createOpen,
      setCreateOpen,
      paletteOpen,
      setPaletteOpen,
      shortcutsOpen,
      setShortcutsOpen,
      pendingChord,
      pinnedRoutes,
      togglePinRoute,
      isPinned,
      openLmStudio,
    }),
    [
      activePane,
      closeSplit,
      createOpen,
      focusMode,
      infoPanelOpen,
      inspectEntity,
      inspectorTarget,
      isPinned,
      openLmStudio,
      openSplit,
      paletteOpen,
      pendingChord,
      pinnedRoutes,
      setSplitRatio,
      setSplitRoute,
      shortcutsOpen,
      sidebarOpen,
      splitRatio,
      splitRoute,
      toggleFocusMode,
      toggleInfoPanel,
      togglePinRoute,
      toggleSidebar,
      toggleSplit,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
