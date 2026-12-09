const DEFAULT_ELEPHANT_URL = "https://elephant.tony-walteur.workers.dev";
const CONNECT_TOKEN_RE = /^elbr_[A-Za-z0-9_-]{20,128}$/;
const $ = (id) => document.getElementById(id);
let previousUnread = null;

function ago(ms) {
  if (!ms) return null;
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

function setCheck(id, tone, text) {
  const el = $(id);
  el.className = `check ${tone}`;
  el.querySelector(".value").textContent = text;
}

async function load() {
  const stored = await chrome.storage.local.get(["elephantUrl", "token", "autoOpenTab", "status"]);
  const liAt = await chrome.cookies.get({ url: "https://www.linkedin.com", name: "li_at" });
  return { ...stored, status: stored.status || {}, signedIn: Boolean(liAt) };
}

function render(data) {
  const { status, token, signedIn } = data;
  const validToken = typeof token === "string" && CONNECT_TOKEN_RE.test(token.trim());
  const name = status.account && status.account.displayName;

  setCheck(
    "check-linkedin",
    signedIn ? "ok" : "warn",
    signedIn ? "Signed in on linkedin.com" : "Sign in on linkedin.com first",
  );

  if (!validToken) {
    setCheck("check-elephant", "warn", "Not connected: paste Connect Token below");
  } else if (status.state === "paused") {
    setCheck("check-elephant", "warn", "Paused by workspace administrator");
  } else if (status.state === "rate-limited") {
    setCheck("check-elephant", "warn", "Rate limited, waiting to retry");
  } else if (status.state === "error") {
    setCheck("check-elephant", "err", "Connection needs attention");
  } else if (status.state === "pairing" || (!name && status.running)) {
    setCheck("check-elephant", "busy", "Connecting to Elephant...");
  } else {
    setCheck("check-elephant", "ok", name ? `Connected as ${name}` : "Connected to Elephant");
  }

  const last = ago(status.lastPollAt);
  const latencySuffix =
    typeof status.lastLatencyMs === "number" ? ` (${status.lastLatencyMs} ms)` : "";
  if (status.running) setCheck("check-sync", "busy", "Syncing with Elephant...");
  else if (!validToken) setCheck("check-sync", "", "Waiting for Connect Token");
  else if (status.state === "paused") setCheck("check-sync", "warn", "Paused by workspace admin");
  else if (last) {
    setCheck(
      "check-sync",
      status.state === "error" || status.state === "rate-limited" ? "warn" : "ok",
      `Last synced ${last}${latencySuffix}`,
    );
  } else {
    setCheck("check-sync", "", "Not synced yet");
  }

  const live =
    validToken &&
    status.state === "connected" &&
    status.lastPollAt &&
    Date.now() - status.lastPollAt < 120000;
  $("live").hidden = !live;

  const stats = status.stats;
  const unread = stats ? stats.unread : null;
  const unreadEl = $("unread");
  unreadEl.textContent = unread === null || unread === undefined ? "-" : String(unread);
  if (previousUnread !== null && unread > previousUnread) {
    unreadEl.classList.remove("bump");
    void unreadEl.offsetWidth;
    unreadEl.classList.add("bump");
  }
  previousUnread = unread ?? null;

  const dms = stats ? stats.sentLast24h ?? 0 : null;
  const dmCap = stats ? stats.dailySendCap ?? 40 : null;
  const invites = stats && typeof stats.invitesToday === "number" ? stats.invitesToday : null;
  const inviteCap = stats && typeof stats.dailyInviteCap === "number" ? stats.dailyInviteCap : null;
  $("sent").textContent = dms === null ? "-" : String(dms);
  $("cap").textContent = dmCap !== null ? ` / ${dmCap}` : "";
  $("meter").style.transform = `scaleX(${dmCap ? Math.min(1, (dms || 0) / dmCap) : 0})`;
  $("quota-caption").textContent =
    invites !== null && inviteCap !== null
      ? `Messages today · Invites ${invites}/${inviteCap}`
      : "messages sent today";

  const alert = $("alert");
  alert.hidden = !status.message;
  alert.textContent = status.message || "";

  const sync = $("sync");
  sync.disabled = !validToken || Boolean(status.running);
  sync.querySelector(".spinner").hidden = !status.running;
  sync.querySelector(".sync-label").textContent = status.running
    ? "Syncing..."
    : "Sync LinkedIn Now";
}

async function refresh() {
  render(await load());
}

async function init() {
  $("version").textContent = chrome.runtime.getManifest().version;
  const data = await load();
  $("elephantUrl").value = data.elephantUrl || DEFAULT_ELEPHANT_URL;
  $("token").value = data.token || "";
  $("autoOpenTab").checked = data.autoOpenTab !== false;
  if (!data.token) {
    $("settings").open = true;
  }
  render(data);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.status || changes.token)) void refresh();
  });
  setInterval(() => void refresh(), 1000);
}

$("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const raw = $("elephantUrl").value.trim().replace(/\/+$/, "") || DEFAULT_ELEPHANT_URL;
  let origin;
  try {
    origin = new URL(raw).origin;
  } catch {
    $("alert").hidden = false;
    $("alert").textContent = "That Elephant workspace URL is not valid.";
    return;
  }
  const tokenVal = $("token").value.trim();
  if (tokenVal && !CONNECT_TOKEN_RE.test(tokenVal)) {
    $("alert").hidden = false;
    $("alert").textContent =
      "Connect Token must start with elbr_ (copy it from Elephant LinkedIn & Outreach).";
    return;
  }
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!local) {
    if (!origin.startsWith("https://")) {
      $("alert").hidden = false;
      $("alert").textContent = "Use https:// for a remote Elephant workspace.";
      return;
    }
    if (origin !== DEFAULT_ELEPHANT_URL) {
      const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
      if (!granted) {
        $("alert").hidden = false;
        $("alert").textContent = "Permission for that Elephant workspace was refused.";
        return;
      }
    }
  }
  $("alert").hidden = true;
  await chrome.storage.local.set({
    elephantUrl: origin,
    token: tokenVal,
    autoOpenTab: $("autoOpenTab").checked,
  });
  await chrome.runtime.sendMessage({ type: "sync-now" }).catch(() => undefined);
  await refresh();
});

$("sync").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "sync-now" }).catch(() => undefined);
  await refresh();
});

async function openElephant(path) {
  const { elephantUrl } = await chrome.storage.local.get("elephantUrl");
  const base = (elephantUrl || DEFAULT_ELEPHANT_URL).replace(/\/+$/, "");
  await chrome.tabs.create({ url: `${base}${path}` });
  window.close();
}

// -- 1-Click "Save LinkedIn Profile to Elephant CRM" -------------------------

let clipTabId = null;
let clipCampaignId = null;

function showClipResult(text, error = false, openLink = false) {
  const box = $("clip-result");
  box.hidden = !text;
  box.className = `clip-result${error ? " err" : ""}`;
  box.querySelector(".clip-result-text").textContent = text;
  $("clip-open").hidden = !openLink;
}

const PROFILE_PAGE = /^https:\/\/(?:www\.|[a-z]{2}\.)?linkedin\.com\/in\/[A-Za-z0-9%._-]{3,100}\/?/;

function personFromTitle(title) {
  return (
    String(title || "")
      .replace(/^\(\d+\+?\)\s*/, "")
      .split(" | ")
      .map((part) => part.trim())
      .filter(
        (part) =>
          part &&
          !/^(?:linkedin|experience|education|skills|activity)$/i.test(part),
      )[0] || ""
  );
}

async function initClip() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !PROFILE_PAGE.test(tab.url || "")) return;
  clipTabId = tab.id;
  $("clip").hidden = false;
  $("clip").open = true;
  $("clip-person").textContent = personFromTitle(tab.title) || "LinkedIn profile";

  const select = $("clip-campaign");
  select.replaceChildren();
  const answer = await chrome.runtime.sendMessage({ type: "clip-campaigns" }).catch(() => null);
  const campaigns =
    answer && answer.ok && Array.isArray(answer.campaigns) && answer.campaigns.length > 0
      ? answer.campaigns
      : [{ id: "crm_general", title: "Elephant CRM (General Pipeline)" }];

  if (answer && answer.ok === false && answer.error) {
    showClipResult(answer.error, true);
  }
  for (const c of campaigns) {
    const option = document.createElement("option");
    option.value = c.id;
    option.textContent = c.title || c.name;
    if (answer && c.id === answer.activeCampaignId) option.selected = true;
    select.append(option);
  }
}

$("clip-add").addEventListener("click", async () => {
  const button = $("clip-add");
  const campaignId = $("clip-campaign").value || "crm_general";
  const basis = document.querySelector('input[name="clip-basis"]:checked');
  if (clipTabId === null || !basis) return;
  button.disabled = true;
  button.querySelector(".spinner").hidden = false;
  button.querySelector(".clip-label").textContent = "Saving profile...";
  showClipResult("");
  const answer = await chrome.runtime
    .sendMessage({ type: "clip-add", tabId: clipTabId, campaignId, lawfulBasis: basis.value })
    .catch((err) => ({ ok: false, error: String(err) }));
  button.disabled = false;
  button.querySelector(".spinner").hidden = true;
  button.querySelector(".clip-label").textContent = "Save LinkedIn Profile to Elephant CRM";
  const outcome = answer && answer.ok ? answer.outcome : null;
  if (!outcome) {
    return showClipResult((answer && answer.error) || "Elephant did not answer.", true);
  }
  clipCampaignId = campaignId;
  if (outcome.status === "added") {
    showClipResult(`${outcome.name} saved to Elephant CRM.`, false, true);
  } else if (outcome.status === "updated") {
    showClipResult(`${outcome.name} updated in Elephant CRM.`, false, true);
  } else {
    showClipResult(outcome.reason || "Profile could not be saved.", true);
  }
});

$("clip-open").addEventListener(
  "click",
  () =>
    void openElephant(
      clipCampaignId && clipCampaignId !== "crm_general"
        ? `/gtm/outbound?tab=autopilot&campaign=${encodeURIComponent(clipCampaignId)}`
        : "/gtm/outbound?tab=autopilot",
    ),
);
$("open").addEventListener("click", () => void openElephant("/gtm/outbound"));
$("settings-link").addEventListener("click", () => void openElephant("/gtm/crm"));

void init();
void initClip();
