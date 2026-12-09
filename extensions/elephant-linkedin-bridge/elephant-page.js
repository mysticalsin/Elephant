// Content script on the Elephant web app. Relays between the Elephant UI
// (window.postMessage) and the extension's service worker:
//   page -> extension: hello, pair (one-click elbr_ pairing), nudge (sync now),
//                      live (the outreach panel is open and visible)
//   extension -> page: status, paired (never the bearer token or any cookie)
// The service worker checks that this tab's origin is an allowed Elephant
// address before acting on anything relayed from here.
(() => {
  const FROM_PAGE = "elephant-linkedin-page";
  const FROM_EXTENSION = "elephant-linkedin-extension";
  const TOKEN = /^elbr_[A-Za-z0-9_-]{20,128}$/;

  function toPage(message) {
    window.postMessage({ source: FROM_EXTENSION, ...message }, window.location.origin);
  }

  async function relay(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return null; // extension reloaded or service worker unavailable
    }
  }

  async function announce() {
    const answer = await relay({ type: "page-status" });
    if (answer && answer.ok) toPage({ type: "status", status: answer.status });
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== FROM_PAGE || typeof data.type !== "string") return;
    switch (data.type) {
      case "hello":
        await announce();
        break;
      case "pair": {
        if (typeof data.token !== "string" || !TOKEN.test(data.token.trim())) return;
        const answer = await relay({ type: "pair", token: data.token.trim() });
        toPage({
          type: "paired",
          ok: Boolean(answer && answer.ok),
          error: (answer && answer.error) || null,
        });
        await announce();
        break;
      }
      case "nudge":
        await relay({ type: "sync-now" });
        break;
      case "live":
        await relay({ type: "live" });
        break;
      default:
        break;
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "status") toPage({ type: "status", status: message.status });
  });

  void announce();
})();
