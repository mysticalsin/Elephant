import { useCallback, useSyncExternalStore } from 'react';

/** Videos picked for the next screening. Lives for the browser tab only: it is a working list, not a record. */
const KEY = 'vision.reel';
export const MAX_REEL = 20;

const EMPTY: readonly string[] = [];
let current: readonly string[] | null = null;
const listeners = new Set<() => void>();

function read(): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return EMPTY;
    const ids = parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
    return [...new Set(ids)].slice(0, MAX_REEL);
  } catch {
    // Storage blocked or unreadable (private windows, cleared site data): the reel still works in memory.
    return EMPTY;
  }
}

function get(): readonly string[] {
  current ??= read();
  return current;
}

function set(next: readonly string[]): void {
  current = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* kept in memory only */
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export type AddResult = 'added' | 'exists' | 'full';

export const reel = {
  get,
  has: (id: string) => get().includes(id),
  add(id: string): AddResult {
    const ids = get();
    if (ids.includes(id)) return 'exists';
    if (ids.length >= MAX_REEL) return 'full';
    set([...ids, id]);
    return 'added';
  },
  remove(id: string): void {
    if (get().includes(id)) set(get().filter((x) => x !== id));
  },
  /** Puts the reel in this order. Ids that are not in the reel are ignored and ones left out keep their place at the end. */
  reorder(order: readonly string[]): void {
    const ids = get();
    const known = order.filter((id, i) => ids.includes(id) && order.indexOf(id) === i);
    const next = [...known, ...ids.filter((id) => !known.includes(id))];
    if (next.some((id, i) => id !== ids[i])) set(next);
  },
  clear(): void {
    if (get().length > 0) set(EMPTY);
  },
  /** Calls `listener` after every change; returns the unsubscribe. */
  subscribe,
  /** Forgets the in-memory copy so the next read comes from storage (tests). */
  reload(): void {
    current = null;
    listeners.forEach((l) => l());
  },
};

/** The reel as React state: `ids` in the order added, plus the actions. */
export function useReel() {
  const ids = useSyncExternalStore(subscribe, get, () => EMPTY);
  const toggle = useCallback((id: string): AddResult | 'removed' => {
    if (reel.has(id)) {
      reel.remove(id);
      return 'removed';
    }
    return reel.add(id);
  }, []);
  return {
    ids,
    count: ids.length,
    isFull: ids.length >= MAX_REEL,
    has: (id: string) => ids.includes(id),
    add: reel.add,
    remove: reel.remove,
    reorder: reel.reorder,
    clear: reel.clear,
    toggle,
  };
}
