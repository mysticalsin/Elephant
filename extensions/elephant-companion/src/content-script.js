/**
 * Elephant Companion Content Script (#44) for Gmail, Outlook, LinkedIn & HubSpot.
 * Ported from mysticalsin/polo/apps/chrome-extension SPA MutationObserver pattern.
 */
(function initElephantCompanion() {
  const BADGE_ID = 'elephant-companion-fab';
  if (document.getElementById(BADGE_ID)) return;

  const fab = document.createElement('button');
  fab.id = BADGE_ID;
  fab.type = 'button';
  fab.className = 'elephant-fab';
  fab.textContent = '🐘 Elephant Proof';
  fab.addEventListener('click', () => {
    const query = window.prompt('Search Elephant Deal Rooms & Proof Videos:', '') ?? '';
    chrome.runtime.sendMessage({ type: 'SEARCH_PROOF', query }, (res) => {
      if (!res?.ok) {
        window.alert('Sign in to your Elephant workspace first to search proof.');
        return;
      }
      const rooms = res.data?.rooms || [];
      if (rooms.length === 0) {
        window.alert('No matching Deal Rooms found.');
        return;
      }
      const top = rooms[0];
      const snippet = `${top.title} (${top.accountName}) — ${res.origin}/room/${top.slug}`;
      void navigator.clipboard?.writeText(snippet);
      window.alert(`Copied Deal Room card to clipboard:\n${snippet}`);
    });
  });
  document.body.appendChild(fab);
})();
