// Elephant LinkedIn Sync - Chrome MV3 service worker.
//
// Polls `${baseUrl}/bridge/linkedin/poll` using your private Connect Token,
// executes allowlisted LinkedIn requests inside a local `www.linkedin.com` tab
// using your own browser session, and reports outcomes back to Elephant.
//
// Zero eval. Your LinkedIn cookies never leave this browser.

import { LINKEDIN_ORIGIN, checkLinkedInRequest } from "./allowlist.js";
import { parseCapturedQuery } from "./queries.js";
import {
  cleanLines,
  isReadablePage,
  profileDrawn,
  profilePageUrl,
  readOpenProfilePage,
  scrollStep,
} from "./profile-page.js";

const VERSION = chrome.runtime.getManifest().version;
const ALARM = "elephant-linkedin-poll";
const RETRY_ALARM = "elephant-linkedin-retry";
const DEFAULT_ELEPHANT_URL = "https://elephant.tony-walteur.workers.dev";
const LOCAL_ORIGIN_PATTERN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const LINKEDIN_HOST_ORIGIN_PATTERN = /^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com$/i;
const MAX_POLLS_PER_CYCLE = 4;
const MAX_RESPONSE_CHARS = 3000000;
const TAB_LOAD_TIMEOUT_MS = 30000;
const QUERY_NAMES = ["messengerConversations", "messengerMessages"];
const MAX_QUERIES_PER_NAME = 6;
const BRIDGE_TOKEN_PATTERN = /^elbr_[A-Za-z0-9_-]{20,128}$/;
/** The Elephant page pings every 15 s while visible; it counts as live for 45 s. */
const LIVE_WINDOW_MS = 45000;
const LIVE_POLL_GAP_MS = 12000;
const ACTIVITY_MIN_GAP_MS = 15000;
const MIN_CYCLE_GAP_MS = 1500;
const REMOTE_SCRIPT_ID = "elephant-page-remote";

const BRIDGE_ENDPOINTS = {
  poll: "/bridge/linkedin/poll",
  result: "/bridge/linkedin/result",
  profileRead: "/bridge/linkedin/profile-read",
  clip: "/bridge/linkedin/clip",
};

// -- Settings and status -----------------------------------------------------

async function settings() {
  const stored = await chrome.storage.local.get(["elephantUrl", "token", "autoOpenTab"]);
  return {
    elephantUrl: String(stored.elephantUrl || DEFAULT_ELEPHANT_URL).replace(/\/+$/, ""),
    hasCustomUrl: Boolean(stored.elephantUrl),
    token: String(stored.token || "").trim(),
    autoOpenTab: stored.autoOpenTab !== false,
  };
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function isLinkedInOrigin(origin) {
  return typeof origin === "string" && LINKEDIN_HOST_ORIGIN_PATTERN.test(origin);
}

async function elephantOrigin() {
  return originOf((await settings()).elephantUrl);
}

async function isTrustedElephantOrigin(senderOrigin) {
  if (!senderOrigin) return false;
  const cfg = await settings();
  const configured = originOf(cfg.elephantUrl);
  if (senderOrigin === configured) return true;
  if (!cfg.hasCustomUrl && LOCAL_ORIGIN_PATTERN.test(senderOrigin)) return true;
  if (senderOrigin === DEFAULT_ELEPHANT_URL) return true;
  return false;
}

/** What the Elephant page and popup may read: never the bearer token itself. */
async function publicStatus() {
  const [{ status = {} }, cfg, queries] = await Promise.all([
    chrome.storage.local.get("status"),
    settings(),
    capturedQueries(),
  ]);
  const capturedQueryCount = Object.values(queries).reduce(
    (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
    0,
  );
  return {
    version: VERSION,
    paired: BRIDGE_TOKEN_PATTERN.test(cfg.token),
    state: status.state || "idle",
    running: Boolean(status.running),
    message: status.message || "",
    sessionPresent: Boolean(status.sessionPresent),
    accountName: (status.account && status.account.displayName) || null,
    lastPollAt: status.lastPollAt || null,
    lastRunAt: status.lastRunAt || null,
    lastLatencyMs: typeof status.lastLatencyMs === "number" ? status.lastLatencyMs : null,
    capturedQueryCount,
    stats: status.stats || null,
  };
}

async function broadcastStatus() {
  const origin = await elephantOrigin();
  if (!origin) return;
  let tabs;
  try {
    tabs = await chrome.tabs.query({ url: `${origin}/*` });
  } catch {
    return;
  }
  if (!tabs.length) return;
  const status = await publicStatus();
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: "status", status }).catch(() => undefined);
  }
}

async function setStatus(patch) {
  const { status = {} } = await chrome.storage.local.get("status");
  await chrome.storage.local.set({ status: { ...status, ...patch, updatedAt: Date.now() } });
  await broadcastStatus();
}

async function setBadge(state, unread) {
  try {
    if (state === "error") {
      await chrome.action.setBadgeBackgroundColor({ color: "#FF9A62" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ color: "#16232A" });
      }
      await chrome.action.setBadgeText({ text: "!" });
      return;
    }
    if (state === "paused" || state === "rate-limited") {
      await chrome.action.setBadgeBackgroundColor({ color: "#5B6B70" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ color: "#FFFFFF" });
      }
      await chrome.action.setBadgeText({ text: "" });
      return;
    }
    await chrome.action.setBadgeBackgroundColor({ color: "#16232A" });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: "#C7DF4E" });
    }
    await chrome.action.setBadgeText({
      text: unread > 0 ? (unread > 99 ? "99+" : String(unread)) : "",
    });
  } catch {
    // badge is cosmetic
  }
}

// -- GraphQL query ids used by LinkedIn's web app ----------------------------

async function captureQuery(url) {
  const captured = parseCapturedQuery(url);
  if (!captured) return;
  const { name, queryId, variables } = captured;
  const { queries = {} } = await chrome.storage.local.get("queries");
  const list = Array.isArray(queries[name]) ? queries[name] : [];
  const key = (q) => `${q.queryId}|${[...q.variables].sort().join(",")}`;
  const entry = { queryId, variables };
  if (list.length && key(list[0]) === key(entry)) return;
  const next = [entry, ...list.filter((q) => key(q) !== key(entry))].slice(0, MAX_QUERIES_PER_NAME);
  await chrome.storage.local.set({ queries: { ...queries, [name]: next } });
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    void captureQuery(details.url);
  },
  { urls: ["https://*.linkedin.com/voyager/api/voyagerMessagingGraphQL/*"] },
);

async function capturedQueries() {
  const { queries = {} } = await chrome.storage.local.get("queries");
  const out = {};
  for (const name of QUERY_NAMES) if (Array.isArray(queries[name])) out[name] = queries[name];
  return out;
}

// -- LinkedIn session and tab ------------------------------------------------

async function linkedInSession() {
  const [liAt, jsession] = await Promise.all([
    chrome.cookies.get({ url: LINKEDIN_ORIGIN, name: "li_at" }),
    chrome.cookies.get({ url: LINKEDIN_ORIGIN, name: "JSESSIONID" }),
  ]);
  return {
    present: Boolean(liAt && liAt.value),
    csrf: jsession && jsession.value ? jsession.value.replace(/^"|"$/g, "") : null,
  };
}

function waitForTab(tabId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(false);
    }, TAB_LOAD_TIMEOUT_MS);
    function listener(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(true);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function linkedInTab(autoOpen) {
  const tabs = await chrome.tabs.query({
    url: ["https://www.linkedin.com/*", "https://*.linkedin.com/*"],
  });
  const usable =
    tabs.find(
      (t) =>
        t.status === "complete" &&
        !t.discarded &&
        typeof t.url === "string" &&
        t.url.startsWith(`${LINKEDIN_ORIGIN}/`),
    ) ||
    tabs.find((t) => t.status === "complete" && !t.discarded) ||
    tabs.find((t) => !t.discarded);
  if (usable) {
    if (usable.status !== "complete") await waitForTab(usable.id);
    return usable.id;
  }
  if (!autoOpen) return null;
  const tab = await chrome.tabs.create({
    url: `${LINKEDIN_ORIGIN}/messaging/`,
    active: false,
    pinned: true,
  });
  return (await waitForTab(tab.id)) ? tab.id : null;
}

/** Runs inside the LinkedIn tab (isolated world): a same-origin Voyager fetch with JSESSIONID CSRF. */
async function fetchInPage(origin, request, csrf, maxChars) {
  try {
    const pageOrigin =
      typeof window !== "undefined" &&
      window.location &&
      /^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com$/i.test(window.location.origin)
        ? window.location.origin
        : origin;
    const response = await fetch(pageOrigin + request.path, {
      method: request.method,
      headers: { ...(request.headers || {}), "csrf-token": csrf },
      body: request.method === "POST" ? request.body : undefined,
      credentials: "include",
    });
    const text = await response.text();
    if (text.length > maxChars) {
      return {
        status: response.status,
        body: "",
        finalUrl: response.url,
        error: "LinkedIn answer too large to relay.",
      };
    }
    return { status: response.status, body: text, finalUrl: response.url, error: null };
  } catch (err) {
    return {
      status: 0,
      body: "",
      finalUrl: null,
      error: String((err && err.message) || err).slice(0, 300),
    };
  }
}

async function runTask(task, session, cfg) {
  const refused = checkLinkedInRequest(task && task.request);
  if (refused) {
    return { status: 0, body: "", finalUrl: null, error: `Refused by extension allowlist: ${refused}` };
  }
  if (!session.csrf) {
    return { status: 0, body: "", finalUrl: null, error: "No LinkedIn session in this browser." };
  }
  const tabId = await linkedInTab(cfg.autoOpenTab);
  if (tabId === null) {
    return {
      status: 0,
      body: "",
      finalUrl: null,
      error: "No LinkedIn tab available. Open linkedin.com in this browser.",
    };
  }
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: fetchInPage,
      args: [LINKEDIN_ORIGIN, task.request, session.csrf, MAX_RESPONSE_CHARS],
    });
    return (
      (injection && injection.result) || {
        status: 0,
        body: "",
        finalUrl: null,
        error: "The LinkedIn tab did not answer.",
      }
    );
  } catch (err) {
    return {
      status: 0,
      body: "",
      finalUrl: null,
      error: `Could not run in the LinkedIn tab: ${String((err && err.message) || err).slice(0, 200)}`,
    };
  }
}

// -- Elephant Public Bridge API calls (/bridge/linkedin/*) -------------------

class ElephantError extends Error {
  constructor(message, opts = {}) {
    super(message);
    this.status = opts.status || 0;
    this.code = opts.code || null;
    this.retryAfterSeconds = opts.retryAfterSeconds || null;
  }
}

function parseRetryAfterSeconds(raw) {
  if (!raw) return 60;
  const trimmed = String(raw).trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.max(5, Math.min(3600, Math.ceil(numeric)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(5, Math.min(3600, Math.ceil((dateMs - Date.now()) / 1000)));
  }
  return 60;
}

async function callElephant(cfg, path, body) {
  let response;
  try {
    response = await fetch(`${cfg.elephantUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.token}`,
        "X-Elephant-Extension-Version": VERSION,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ElephantError(`Elephant is not reachable at ${cfg.elephantUrl}.`);
  }
  const json = await response.json().catch(() => ({}));
  if (response.status === 401) {
    throw new ElephantError(
      "Connect Token was rejected or revoked. Generate a fresh Connect Token in Elephant LinkedIn & Outreach.",
      { status: 401, code: json.code || "unauthorized" },
    );
  }
  if (response.status === 503 && (!json.code || json.code === "feature_disabled")) {
    throw new ElephantError("Paused by Elephant workspace administrator.", {
      status: 503,
      code: json.code || "feature_disabled",
    });
  }
  if (response.status === 429) {
    const retryAfterSeconds = parseRetryAfterSeconds(
      response.headers.get("Retry-After") || json.retry_after_seconds,
    );
    const errText =
      typeof json.error === "string"
        ? json.error
        : `Sync rate limited. Waiting ${retryAfterSeconds}s before retrying.`;
    throw new ElephantError(errText, {
      status: 429,
      code: json.code || "rate_limited",
      retryAfterSeconds,
    });
  }
  if (!response.ok || json.ok === false) {
    const errText =
      typeof json.error === "string"
        ? json.error
        : json.error && typeof json.error.message === "string"
          ? json.error.message
          : `Elephant answered HTTP ${response.status}.`;
    throw new ElephantError(errText, { status: response.status, code: json.code || null });
  }
  return json;
}

// -- "Save LinkedIn Profile to Elephant CRM" ---------------------------------

async function clip(body) {
  const cfg = await settings();
  if (!BRIDGE_TOKEN_PATTERN.test(cfg.token)) {
    return {
      ok: false,
      error: "Connect the extension with a Connect Token in Elephant LinkedIn & Outreach first.",
    };
  }
  try {
    return await callElephant(cfg, BRIDGE_ENDPOINTS.clip, body);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof ElephantError ? err.message : String((err && err.message) || err),
    };
  }
}

async function addOpenProfile(tabId, campaignId, lawfulBasis) {
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { ok: false, error: "The LinkedIn tab is closed." };
  }
  if (!profilePageUrl(tab.url || "")) {
    return { ok: false, error: "Open a LinkedIn profile (linkedin.com/in/...) first." };
  }
  let page;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: readOpenProfilePage,
    });
    page = injection && injection.result;
  } catch (err) {
    return {
      ok: false,
      error: `The LinkedIn page could not be read: ${String((err && err.message) || err).slice(0, 200)}`,
    };
  }
  const url = page && profilePageUrl(page.url);
  if (!url) return { ok: false, error: "The page is no longer a LinkedIn profile." };
  return clip({
    action: "add",
    campaignId: campaignId || "crm_general",
    lawfulBasis: lawfulBasis === "consent" ? "consent" : "legitimate_interest",
    page: {
      url,
      ...(page.section === "experience" ? { section: "experience" } : {}),
      name: String(page.name || "").slice(0, 200),
      title: String(page.title || "").slice(0, 400),
      ...(typeof page.photo === "string" ? { photo: page.photo.slice(0, 2000) } : {}),
      lines: cleanLines(page.lines),
    },
  });
}

// -- Background profile reads ------------------------------------------------

const DRAW_TIMEOUT_MS = 8000;
const SCROLL_STEPS = 5;
const SCROLL_PAUSE_MS = 250;
const MAX_READS_PER_CYCLE = 60;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function inTab(tabId, func, args = []) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return injection ? injection.result : undefined;
}

async function readerTab(url) {
  const { readerTabId } = await chrome.storage.session.get("readerTabId");
  if (typeof readerTabId === "number") {
    try {
      const tab = await chrome.tabs.update(readerTabId, { url, active: false });
      if (tab) return tab.id;
    } catch {
      // closed by user: open another
    }
  }
  const tab = await chrome.tabs.create({ url, active: false, pinned: true });
  await chrome.storage.session.set({ readerTabId: tab.id });
  return tab.id;
}

async function pageLoaded(tabId) {
  const deadline = Date.now() + TAB_LOAD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(250);
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      return false;
    }
    if (tab.status === "complete" && !tab.pendingUrl && tab.url && tab.url !== "about:blank") {
      return true;
    }
  }
  return false;
}

async function readProfileInBackground(read) {
  if (!read || !isReadablePage(read.url)) {
    return { error: "Refused by extension: not a LinkedIn profile page." };
  }
  try {
    const tabId = await readerTab(read.url);
    if (!(await pageLoaded(tabId))) return { error: "The LinkedIn page did not load." };
    const drawBy = Date.now() + DRAW_TIMEOUT_MS;
    while (Date.now() < drawBy && !(await inTab(tabId, profileDrawn))) await sleep(250);
    for (let i = 0; i <= SCROLL_STEPS; i += 1) {
      await inTab(tabId, scrollStep, [i === SCROLL_STEPS]);
      if (i < SCROLL_STEPS) await sleep(SCROLL_PAUSE_MS);
    }
    const page = await inTab(tabId, readOpenProfilePage, [false]);
    const url = page && profilePageUrl(page.url);
    if (!url) return { error: "LinkedIn showed another page (signed out?)." };
    return {
      page: {
        url,
        ...(page.section === "experience" ? { section: "experience" } : {}),
        name: String(page.name || "").slice(0, 200),
        title: String(page.title || "").slice(0, 400),
        ...(typeof page.photo === "string" ? { photo: page.photo.slice(0, 2000) } : {}),
        lines: cleanLines(page.lines),
      },
    };
  } catch (err) {
    return {
      error: `The LinkedIn page could not be read: ${String((err && err.message) || err).slice(0, 200)}`,
    };
  }
}

// -- Sync cycle --------------------------------------------------------------

let running = false;
let rerun = false;
let scheduled = false;
let lastCycleAt = 0;
let liveUntil = 0;
let rateLimitedUntil = 0;
let activityPending = false;
let lastActivityAt = 0;

function scheduleRetryAlarm(delayMs) {
  try {
    void chrome.alarms.create(RETRY_ALARM, { when: Date.now() + Math.max(5000, delayMs) });
  } catch {
    // fallback timer below if alarms unavailable
  }
}

function requestCycle() {
  if (running) {
    if (Date.now() >= rateLimitedUntil) rerun = true;
    return;
  }
  const now = Date.now();
  if (now < rateLimitedUntil) {
    const remainingMs = rateLimitedUntil - now;
    if (remainingMs >= 60000) {
      scheduleRetryAlarm(remainingMs);
      return;
    }
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      void cycle();
    }, remainingMs);
    return;
  }
  if (scheduled) return;
  scheduled = true;
  const wait = Math.max(0, lastCycleAt + MIN_CYCLE_GAP_MS - now);
  setTimeout(() => {
    scheduled = false;
    void cycle();
  }, wait);
}

async function cycle() {
  if (running) return;
  if (Date.now() < rateLimitedUntil) {
    requestCycle();
    return;
  }
  running = true;
  lastCycleAt = Date.now();
  try {
    const cfg = await settings();
    if (!BRIDGE_TOKEN_PATTERN.test(cfg.token)) {
      await setStatus({
        state: "unpaired",
        message: "Open Elephant LinkedIn & Outreach to generate a Connect Token.",
      });
      await setBadge("unpaired", 0);
      return;
    }
    const session = await linkedInSession();
    await setStatus({ running: true, sessionPresent: session.present });
    let ran = 0;
    let readsThisCycle = 0;
    for (let i = 0; i < MAX_POLLS_PER_CYCLE; i += 1) {
      const pollStartedAt = Date.now();
      const poll = await callElephant(cfg, BRIDGE_ENDPOINTS.poll, {
        extensionVersion: VERSION,
        sessionPresent: session.present,
        live: Date.now() < liveUntil,
        activity: activityPending,
        queries: await capturedQueries(),
      });
      const lastLatencyMs = Math.max(0, Date.now() - pollStartedAt);
      rateLimitedUntil = 0;
      activityPending = false;
      const state = session.present ? "connected" : "no-session";
      await setStatus({
        state,
        message: poll.account && poll.account.lastError ? poll.account.lastError : "",
        account: poll.account || null,
        stats: poll.stats || null,
        lastPollAt: Date.now(),
        lastLatencyMs,
      });
      await setBadge(
        poll.account && poll.account.lastError ? "error" : state,
        (poll.stats && poll.stats.unread) || 0,
      );
      const tasks = Array.isArray(poll.tasks) ? poll.tasks : [];
      const reads = Array.isArray(poll.reads) ? poll.reads : [];
      if (!tasks.length && !reads.length) break;
      for (const read of reads) {
        const answer = await readProfileInBackground(read);
        await callElephant(cfg, BRIDGE_ENDPOINTS.profileRead, {
          readId: read.id,
          jobId: read.id,
          ...answer,
        });
        ran += 1;
        readsThisCycle += 1;
      }
      if (!tasks.length) {
        if (!poll.moreReads || readsThisCycle >= MAX_READS_PER_CYCLE) break;
        await sleep(Math.min(60000, Math.max(1000, Number(poll.readGapMs) || 10000)));
        i -= 1;
        continue;
      }
      let stop = false;
      for (const task of tasks) {
        const answer = await runTask(task, session, cfg);
        await callElephant(cfg, BRIDGE_ENDPOINTS.result, {
          taskId: task.id,
          op: task.op,
          ref: task.ref ?? null,
          leaseId: task.leaseId ?? null,
          ...answer,
        });
        ran += 1;
        if (answer.error || answer.status < 200 || answer.status >= 300) {
          stop = true;
          break;
        }
      }
      if (stop) break;
    }
    if (ran) await setStatus({ lastRunAt: Date.now(), lastRunTasks: ran });
  } catch (err) {
    if (err instanceof ElephantError && (err.status === 503 || err.code === "feature_disabled")) {
      rerun = false;
      await setStatus({
        state: "paused",
        message: "Paused by Elephant workspace administrator.",
      });
      await setBadge("paused", 0);
    } else if (err instanceof ElephantError && err.status === 429) {
      const retrySec = Math.max(5, Math.min(3600, Number(err.retryAfterSeconds) || 60));
      rateLimitedUntil = Date.now() + retrySec * 1000;
      rerun = false;
      await setStatus({
        state: "rate-limited",
        message: `Sync rate limited by Elephant. Waiting ${retrySec}s before next poll.`,
      });
      await setBadge("rate-limited", 0);
      scheduleRetryAlarm(retrySec * 1000);
    } else {
      await setStatus({
        state: "error",
        message: err instanceof ElephantError ? err.message : String((err && err.message) || err),
      });
      await setBadge("error", 0);
    }
  } finally {
    running = false;
    await setStatus({ running: false }).catch(() => undefined);
    if (rerun && Date.now() >= rateLimitedUntil) {
      rerun = false;
      requestCycle();
    } else if (Date.now() < rateLimitedUntil) {
      rerun = false;
      requestCycle();
    }
  }
}

// -- Messages from the popup, Elephant page, and LinkedIn tab ----------------

async function handleMessage(message, sender) {
  const fromTab = Boolean(sender.tab);
  const senderOrigin = originOf(sender.url || "");
  const fromElephant = fromTab && (await isTrustedElephantOrigin(senderOrigin));
  switch (message.type) {
    case "sync-now":
      if (fromTab && !fromElephant) return { ok: false };
      requestCycle();
      return { ok: true };
    case "page-status":
      if (!fromElephant) return { ok: false };
      return { ok: true, status: await publicStatus() };
    case "live":
      if (!fromElephant) return { ok: false };
      liveUntil = Date.now() + LIVE_WINDOW_MS;
      if (!running && Date.now() - lastCycleAt > LIVE_POLL_GAP_MS) requestCycle();
      return { ok: true };
    case "pair":
      if (!fromElephant) {
        return { ok: false, error: "This page is not an authorized Elephant address." };
      }
      if (typeof message.token !== "string" || !BRIDGE_TOKEN_PATTERN.test(message.token.trim())) {
        return { ok: false, error: "Invalid Connect Token. Copy a fresh token from Elephant." };
      }
      rateLimitedUntil = 0;
      await chrome.storage.local.set({ token: message.token.trim(), elephantUrl: senderOrigin });
      await setStatus({ state: "pairing", message: "", account: null, stats: null });
      requestCycle();
      return { ok: true };
    case "clip-campaigns":
      if (fromTab) return { ok: false };
      return clip({ action: "campaigns" });
    case "clip-add":
      if (fromTab) return { ok: false };
      if (typeof message.tabId !== "number") {
        return { ok: false, error: "Open a LinkedIn profile tab first." };
      }
      return addOpenProfile(
        message.tabId,
        typeof message.campaignId === "string" && message.campaignId ? message.campaignId : "crm_general",
        message.lawfulBasis === "consent" ? "consent" : "legitimate_interest",
      );
    case "linkedin-activity":
      if (!fromTab || !isLinkedInOrigin(senderOrigin)) return { ok: false };
      activityPending = true;
      if (Date.now() - lastActivityAt > ACTIVITY_MIN_GAP_MS) {
        lastActivityAt = Date.now();
        requestCycle();
      }
      return { ok: true };
    default:
      return { ok: false };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string" || sender.id !== chrome.runtime.id) return false;
  handleMessage(message, sender).then(sendResponse, (err) =>
    sendResponse({ ok: false, error: String((err && err.message) || err) }),
  );
  return true;
});

// -- Register content script dynamically for custom HTTPS Elephant hosts -----

async function syncElephantContentScript() {
  try {
    const registered = await chrome.scripting.getRegisteredContentScripts({
      ids: [REMOTE_SCRIPT_ID],
    });
    if (registered.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [REMOTE_SCRIPT_ID] });
    }
    const origin = await elephantOrigin();
    if (!origin || !origin.startsWith("https://") || origin === DEFAULT_ELEPHANT_URL) return;
    if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) return;
    await chrome.scripting.registerContentScripts([
      {
        id: REMOTE_SCRIPT_ID,
        matches: [`${origin}/*`],
        js: ["elephant-page.js"],
        runAt: "document_idle",
      },
    ]);
  } catch {
    // fallback: paste elbr_ token manually in popup settings
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.elephantUrl) void syncElephantContentScript();
});

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM);
  if (!existing) await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm();
  void syncElephantContentScript();
});
chrome.runtime.onStartup.addListener(() => void ensureAlarm());
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM || alarm.name === RETRY_ALARM) requestCycle();
});
void ensureAlarm();
