/**
 * Elephant Companion Service Worker (#44), ported from mysticalsin/polo/apps/chrome-extension.
 * Calls Elephant /api/companion/search and /api/intent/overview using stored workspace origin.
 */
async function getOrigin() {
  const res = await chrome.storage.sync.get({ elephantOrigin: 'https://elephant.workers.dev' });
  return String(res.elephantOrigin || 'https://elephant.workers.dev').replace(/\/$/, '');
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'SEARCH_PROOF') {
    (async () => {
      try {
        const origin = await getOrigin();
        const resp = await fetch(`${origin}/api/companion/search?q=${encodeURIComponent(msg.query || '')}`, {
          credentials: 'include',
        });
        const data = resp.ok ? await resp.json() : { rooms: [], videos: [] };
        sendResponse({ ok: resp.ok, data, origin });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Network error' });
      }
    })();
    return true;
  }
  return false;
});
