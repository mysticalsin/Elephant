import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router';

export interface InspectorTarget {
  kind: string;
  id: string;
  label: string;
  href?: string | undefined;
}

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
  openLmStudio: () => void;
}

export const SUPPORTED_SPLIT_ROUTES = [
  '/chat',
  '/gtm/crm',
  '/sign',
  '/landings',
  '/docs',
  '/tasks',
  '/calendar',
  '/gtm/inbox',
  '/gtm/outbound',
  '/gtm/agent',
  '/gtm/skills',
  '/gtm/connections',
  '/library',
] as const;

export function normalizeSplitRoute(raw: string): string {
  const pathOnly = (raw.split(/[?#]/)[0] ?? raw).trim();
  if (pathOnly === '/gtm/crm' || pathOnly.startsWith('/gtm/crm/')) return '/gtm/crm';
  if (pathOnly === '/chat' || pathOnly.startsWith('/chat/')) return '/chat';
  if (pathOnly === '/docs' || pathOnly.startsWith('/docs/')) return '/docs';
  if (pathOnly === '/tasks' || pathOnly.startsWith('/tasks/')) return '/tasks';
  if (pathOnly === '/calendar' || pathOnly.startsWith('/calendar/')) return '/calendar';
  if (pathOnly === '/sign' || pathOnly.startsWith('/sign/')) return '/sign';
  if (pathOnly === '/landings' || pathOnly.startsWith('/landings/')) return '/landings';
  if (pathOnly === '/gtm/inbox' || pathOnly.startsWith('/gtm/inbox/')) return '/gtm/inbox';
  if (pathOnly === '/gtm/outbound' || pathOnly.startsWith('/gtm/outbound/')) return '/gtm/outbound';
  if (pathOnly === '/gtm/agent' || pathOnly.startsWith('/gtm/agent/')) return '/gtm/agent';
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
  if (pathname.startsWith('/docs')) return '/tasks';
  if (pathname.startsWith('/tasks')) return '/calendar';
  if (pathname.startsWith('/calendar')) return '/tasks';
  if (pathname.startsWith('/sign')) return '/gtm/crm';
  if (pathname.startsWith('/landings')) return '/library';
  if (pathname.startsWith('/gtm/outbound')) return '/gtm/inbox';
  return '/chat';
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
  openLmStudio: dispatchOpenLmStudio,
};

const WorkspaceContext = createContext<WorkspaceContextValue>(FALLBACK_CONTEXT);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [splitRoute, setSplitRouteState] = useState<string | null>(null);
  const [splitRatio, setSplitRatioState] = useState(0.5);
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  const [focusMode, setFocusMode] = useState(false);
  const [infoPanelOpen, setInfoPanelOpen] = useState(false);
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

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

  const openLmStudio = useCallback(() => {
    dispatchOpenLmStudio();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const keyLower = event.key.toLowerCase();

      // Cmd/Ctrl + K: Universal Command Palette
      if ((event.metaKey || event.ctrlKey) && !event.altKey && keyLower === 'k') {
        event.preventDefault();
        setCreateOpen(false);
        setPaletteOpen((prev) => !prev);
        return;
      }

      // Cmd/Ctrl + .: Toggle Sidebar
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === '.') {
        event.preventDefault();
        setSidebarOpen((prev) => !prev);
        return;
      }

      // Shift + Escape: Toggle Focus Mode
      if (event.shiftKey && event.key === 'Escape' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setFocusMode((prev) => !prev);
        return;
      }

      // Bare single-key Macro shortcuts ignore inputs, modified keys, and active dialogs
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (keyLower === 'c' && !event.shiftKey) {
        if (hasOpenModalDialog() && !createOpen) return;
        event.preventDefault();
        setPaletteOpen(false);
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
  }, [createOpen, toggleSplit]);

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
      openLmStudio,
      openSplit,
      paletteOpen,
      setSplitRatio,
      setSplitRoute,
      sidebarOpen,
      splitRatio,
      splitRoute,
      toggleFocusMode,
      toggleInfoPanel,
      toggleSidebar,
      toggleSplit,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
