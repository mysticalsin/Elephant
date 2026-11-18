import { useEffect } from 'react';
import { BROWSER_STORES } from '@vision/core';

/** Keys a screening page may keep, and only after the viewer clicks Allow. */
export const VIEWER_STORAGE_KEYS = BROWSER_STORES.map((store) => store.key);

let persist = false;
let depth = 0;
let originalSet: typeof Storage.prototype.setItem | null = null;

/**
 * While a viewer page is open, nothing is written to localStorage or sessionStorage until Allow.
 * Staff pages never install this, so their own keys keep working.
 */
export function installViewerStorageGuard(): () => void {
  if (depth === 0) {
    originalSet = Storage.prototype.setItem;
    const saved = originalSet;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (!persist) return;
      saved.call(this, key, value);
    };
  }
  depth += 1;
  persist = false;
  return () => {
    depth -= 1;
    if (depth === 0 && originalSet) {
      Storage.prototype.setItem = originalSet;
      originalSet = null;
      persist = false;
    }
  };
}

export function setViewerPersistence(on: boolean): void {
  persist = on;
}

/** Removes the viewer keys from both stores. The HttpOnly viewer cookie is not one of them. */
export function clearViewerStorage(): void {
  for (const key of VIEWER_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage blocked */
    }
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* storage blocked */
    }
  }
}

/** Blocks browser storage for the lifetime of a viewer page. */
export function useViewerStorageGuard(): void {
  useEffect(() => installViewerStorageGuard(), []);
}
