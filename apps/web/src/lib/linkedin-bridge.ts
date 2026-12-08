import { useCallback, useEffect, useRef, useState } from 'react';

/* The Elephant LinkedIn Bridge extension injects a small relay into this page
 * (extensions/elephant-linkedin-bridge/elephant-page.js). Messages travel over
 * window.postMessage on this origin only, and the service worker verifies the
 * tab origin before acting on any command. */

export const ELEPHANT_LINKEDIN_FROM_PAGE = 'elephant-linkedin-page';
export const ELEPHANT_LINKEDIN_FROM_EXTENSION = 'elephant-linkedin-extension';
const LIVE_PING_MS = 15_000;
const PAIR_TIMEOUT_MS = 5_000;

export interface ExtensionStatus {
  version: string;
  paired: boolean;
  state: string;
  running: boolean;
  message: string;
  sessionPresent: boolean;
  accountName: string | null;
  lastPollAt: number | null;
}

export interface BridgePairResult {
  ok: boolean;
  error?: string | undefined;
}

export interface BridgeExtension {
  /** True once the extension content script has answered on this page. */
  detected: boolean;
  status: ExtensionStatus | null;
  /** Hand a fresh pairing token to the extension (one-click pairing). */
  pair: (token: string) => Promise<BridgePairResult>;
  /** Ask the extension to sync immediately after queueing outreach. */
  nudge: () => void;
}

function postToExtension(message: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  window.postMessage(
    { source: ELEPHANT_LINKEDIN_FROM_PAGE, ...message },
    window.location.origin,
  );
}

function parseExtensionStatus(raw: unknown): ExtensionStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return {
    version: typeof record.version === 'string' ? record.version : '',
    paired: record.paired === true,
    state: typeof record.state === 'string' ? record.state : 'idle',
    running: record.running === true,
    message: typeof record.message === 'string' ? record.message : '',
    sessionPresent: record.sessionPresent === true,
    accountName: typeof record.accountName === 'string' ? record.accountName : null,
    lastPollAt: typeof record.lastPollAt === 'number' ? record.lastPollAt : null,
  };
}

/**
 * Connects React components to the Elephant LinkedIn Bridge Chrome extension
 * over origin-checked `window.postMessage`.
 *
 * `live`: tells the extension this outreach workspace is currently open and visible.
 */
export function useBridgeExtension(live: boolean): BridgeExtension {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const pendingRef = useRef<{
    resolve: (answer: BridgePairResult) => void;
    timer: number;
  } | null>(null);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.source !== ELEPHANT_LINKEDIN_FROM_EXTENSION) return;
      if (data.type === 'status') {
        const next = parseExtensionStatus(data.status);
        if (next) setStatus(next);
      } else if (data.type === 'paired' && pendingRef.current) {
        const current = pendingRef.current;
        pendingRef.current = null;
        window.clearTimeout(current.timer);
        current.resolve(
          typeof data.error === 'string'
            ? { ok: data.ok === true, error: data.error }
            : { ok: data.ok === true },
        );
      }
    }

    window.addEventListener('message', onMessage);
    postToExtension({ type: 'hello' });
    return () => {
      window.removeEventListener('message', onMessage);
      if (pendingRef.current) {
        window.clearTimeout(pendingRef.current.timer);
        pendingRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!live) return;
    const ping = () => {
      if (document.visibilityState === 'visible') postToExtension({ type: 'live' });
    };
    ping();
    const timer = window.setInterval(ping, LIVE_PING_MS);
    document.addEventListener('visibilitychange', ping);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', ping);
    };
  }, [live]);

  const pair = useCallback(
    (token: string) =>
      new Promise<BridgePairResult>((resolve) => {
        if (pendingRef.current) {
          window.clearTimeout(pendingRef.current.timer);
          pendingRef.current.resolve({ ok: false, error: 'Superseded by a newer pairing request.' });
        }
        const timer = window.setTimeout(() => {
          pendingRef.current = null;
          resolve({ ok: false, error: 'The extension did not answer.' });
        }, PAIR_TIMEOUT_MS);
        pendingRef.current = { resolve, timer };
        postToExtension({ type: 'pair', token });
      }),
    [],
  );

  const nudge = useCallback(() => {
    postToExtension({ type: 'nudge' });
  }, []);

  return { detected: status !== null, status, pair, nudge };
}
