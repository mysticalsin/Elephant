// Builds the README screenshots (`npm run showcase`).
//
// Starts the same throwaway server and database as the e2e suite (scripts/e2e-server.mjs, fake AI and media, dev
// outbox), fills it with a demo library of fictional companies, then drives Chromium over it and writes
// docs/readme/*.jpg (and viewer-room.gif). Nothing leaves the machine. No product code is patched: the fake media provider gives
// every upload the same clip, so this script replaces each video's poster and clip through the same internal storage
// endpoint the media container uses, and writes the transcript and a few dates straight into the local database.
//
//   npm run showcase                       everything
//   SHOWCASE_ONLY=library-light,search ... only these shots (the library is still seeded)
//   SHOWCASE_SKIP_BUILD=1 ...              the web app was built already
//   SHOWCASE_PORT=8790 ...                 port of the throwaway server
import './env.ts';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  request,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { signMediaToken } from '../../packages/core/src/index.ts';
import { DATA_AI_SERVICE_LINE, seedPublishedVideo } from '../../e2e/helpers/seed.ts';
import {
  CUSTOMERS,
  DESCRIPTIONS,
  OFFERS,
  REVIEW_TRANSCRIPTS,
  REVIEW_VIDEOS,
  SERVICE_LINES,
  USE_CASES,
  VIDEOS,
  type DemoVideo,
} from './content.ts';
import { renderMedia } from './media.ts';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '../..');
const API_DIR = join(ROOT, 'apps/api');
const OUT = join(ROOT, 'docs/readme');
const PORT = process.env['SHOWCASE_PORT'] ?? '8790';
const BASE = `https://localhost:${PORT}`;
const ONLY = new Set((process.env['SHOWCASE_ONLY'] ?? '').split(',').filter(Boolean));
const MAX_BYTES = 300_000;
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const DAY = 86_400_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message: string) => console.log(`[showcase] ${message}`);

// ------------------------------------------------------------------------------------------------ server

let server: ChildProcess | undefined;

function startServer(): void {
  mkdirSync(join(ROOT, '.cache'), { recursive: true });
  const logFile = openSync(join(ROOT, '.cache/showcase-server.log'), 'w');
  server = spawn('node', ['scripts/e2e-server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      E2E_PORT: PORT,
      E2E_HOST: 'localhost',
      E2E_SKIP_BUILD: process.env['SHOWCASE_SKIP_BUILD'] === '1' ? '1' : '0',
    },
    stdio: ['ignore', logFile, logFile],
    detached: true,
  });
}

function stopServer(): void {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  server = undefined;
}

async function waitForServer(): Promise<void> {
  const client = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const deadline = Date.now() + 360_000;
  try {
    for (;;) {
      if (server?.exitCode != null)
        throw new Error('the server exited: see .cache/showcase-server.log');
      try {
        const res = await client.get('/api/dev/outbox?since=0&to=nobody@mantu.com');
        if (res.ok()) return;
      } catch {
        /* not listening yet */
      }
      if (Date.now() > deadline) throw new Error('the server did not start in 6 minutes');
      await sleep(1000);
    }
  } finally {
    await client.dispose();
  }
}

// ------------------------------------------------------------------------------------------------ helpers

let ipCounter = 0;
/** Sign-in codes and screening creation are rate limited per network: every actor gets its own. */
const nextIp = () => `10.${210 + Math.floor(ipCounter / 250)}.${(ipCounter += 1) % 250}.9`;

const newApi = (ip = nextIp()) =>
  request.newContext({
    baseURL: BASE,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { 'X-Vision-Request': '1', Origin: BASE, 'CF-Connecting-IP': ip },
  });

const CODE_LINE = /^(\d{6})$/m;

async function readCode(api: APIRequestContext, email: string, since: number): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const res = await api.get(`/api/dev/outbox?to=${encodeURIComponent(email)}&since=${since}`);
    const mails = (await res.json()) as { text: string }[];
    for (const mail of mails) {
      const code = CODE_LINE.exec(mail.text)?.[1];
      if (code) return code;
    }
    await sleep(150);
  }
  throw new Error(`no sign-in code mailed to ${email}`);
}

async function ok<T = unknown>(res: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> {
  if (!res.ok()) throw new Error(`${res.url()} answered ${res.status()}: ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Staff sign-in by email code. The returned context holds the session cookie. */
async function signInStaff(email: string): Promise<APIRequestContext> {
  const api = await newApi();
  const since = Date.now();
  const asked = await api.post('/api/auth/otp/request', { data: { email } });
  if (asked.status() !== 202) throw new Error(`code request for ${email}: ${asked.status()}`);
  const code = await readCode(api, email, since);
  await ok(await api.post('/api/auth/otp/verify', { data: { email, code } }));
  return api;
}

function localDb(): string {
  const dir = join(API_DIR, `.wrangler/e2e-state-${PORT}/v3/d1/miniflare-D1DatabaseObject`);
  const file = readdirSync(dir).find((n) => n.endsWith('.sqlite') && !n.includes('metadata'));
  if (!file) throw new Error('no local D1 database found');
  return join(dir, file);
}

const q = (value: string) => `'${value.replace(/'/g, "''")}'`;
const sqlite = (statement: string) =>
  execFileSync('sqlite3', ['-cmd', '.timeout 15000', localDb(), statement], { encoding: 'utf8' });

function secret(name: string): string {
  const text = execFileSync('cat', [join(API_DIR, '.dev.vars.e2e')], { encoding: 'utf8' });
  const value = new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1];
  if (!value) throw new Error(`${name} missing from .dev.vars.e2e`);
  return value;
}

// ------------------------------------------------------------------------------------------------ library

interface Seeded {
  video: DemoVideo;
  id: string;
  versionId: string;
}

interface ReviewPayload {
  version: { id: string };
  detections: { id: string; status: string }[];
}

/** Writes to the media container's own storage endpoint, with a token scoped to this version's prefix. */
async function putObject(
  internal: APIRequestContext,
  token: string,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  // The local worker occasionally resets a connection under load: retry the (idempotent) write.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await internal.put(`/internal/storage/${key}`, {
        data: body,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': contentType,
          'Content-Length': String(body.byteLength),
        },
      });
      if (res.status() === 204) return;
      throw new Error(`storage PUT ${key}: ${res.status()} ${await res.text()}`);
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(500 * attempt);
    }
  }
}

async function replaceMedia(
  browser: Browser,
  internal: APIRequestContext,
  versionPrefix: string,
  art: Parameters<typeof renderMedia>[1],
  seconds: number,
): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'vision-showcase-'));
  try {
    const { poster, hls } = await renderMedia(browser, art, seconds, work);
    const token = await signMediaToken(
      {
        prefix: versionPrefix,
        sourceKey: `${versionPrefix}source/none.mp4`,
        exp: Date.now() + 3_600_000,
      },
      secret('MEDIA_TOKEN_SECRET'),
    );
    await putObject(internal, token, `${versionPrefix}poster.jpg`, poster, 'image/jpeg');
    for (const [name, bytes] of hls) {
      const type = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
      await putObject(internal, token, `${versionPrefix}hls/480p/${name}`, bytes, type);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The searchable transcript: one chunk per minute, as the pipeline builds them. */
function transcriptChunks(segments: { startMs: number; text: string }[]) {
  const chunks: { startMs: number; endMs: number; text: string }[] = [];
  for (const s of segments) {
    const last = chunks[chunks.length - 1];
    if (last && s.startMs - last.startMs < 60_000) {
      last.text += ` ${s.text}`;
      last.endMs = s.startMs + 5000;
    } else chunks.push({ startMs: s.startMs, endMs: s.startMs + 5000, text: s.text });
  }
  return chunks;
}

function writeTranscript(
  versionId: string,
  videoId: string,
  video: Pick<DemoVideo, 'durationSec' | 'transcript'>,
  keepOcr: boolean,
) {
  const segments = video.transcript.map(([sec, text], i, all) => ({
    startMs: sec * 1000,
    endMs: (all[i + 1]?.[0] ?? video.durationSec) * 1000,
    text,
  }));
  const chunks = transcriptChunks(segments);
  sqlite(
    [
      `UPDATE video_analysis SET transcript = ${q(JSON.stringify(segments))}${keepOcr ? '' : ", ocr = '[]'"} WHERE version_id = ${q(versionId)};`,
      `DELETE FROM search_chunks WHERE version_id = ${q(versionId)} AND kind IN ('transcript'${keepOcr ? '' : ", 'ocr'"});`,
      ...chunks.map(
        (c, n) =>
          `INSERT INTO search_chunks (id, video_id, version_id, kind, start_ms, end_ms, text) VALUES (${q(`${versionId}:t${n}`)}, ${q(videoId)}, ${q(versionId)}, 'transcript', ${c.startMs}, ${c.endMs}, ${q(c.text)});`,
      ),
    ].join('\n'),
  );
}

async function seedLibrary(admin: APIRequestContext, browser: Browser) {
  const ids = new Map<string, string>();
  const post = async <T>(path: string, data: unknown) => ok<T>(await admin.post(path, { data }));

  for (const name of SERVICE_LINES) await post('/api/admin/taxonomy/service_line', { name });
  for (const name of OFFERS) await post('/api/admin/taxonomy/offer', { name });
  for (const name of USE_CASES) await post('/api/admin/taxonomy/use_case', { name });
  const listTerms = async (kind: string) =>
    (
      await ok<{ items: { id: string; name: string }[] }>(
        await admin.get(`/api/admin/taxonomy/${kind}`),
      )
    ).items;
  const terms = new Map<string, string>(
    (await Promise.all(['service_line', 'offer', 'use_case'].map(listTerms)))
      .flat()
      .map((t) => [t.name, t.id]),
  );
  terms.set('Data & AI', DATA_AI_SERVICE_LINE);
  for (const c of CUSTOMERS) {
    const { customer } = await post<{ customer: { id: string } }>('/api/admin/customers', c);
    ids.set(c.name, customer.id);
  }
  const term = (name: string) => {
    const id = terms.get(name);
    if (!id) throw new Error(`no taxonomy term called ${name}`);
    return id;
  };

  const internal = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });

  // The local D1 database is shared with the running server: direct writes happen only between API phases, never
  // while requests are in flight (a request that meets a writer fails with a D1 internal error).
  interface Job {
    title: string;
    video?: DemoVideo;
    review?: (typeof REVIEW_VIDEOS)[number];
    index: number;
    id: string;
    versionId: string;
    detections: ReviewPayload['detections'];
  }
  const jobs: Job[] = [
    ...VIDEOS.map((video, index) => ({ title: video.title, video, index })),
    ...REVIEW_VIDEOS.map((review, index) => ({ title: review.title, review, index })),
  ].map((j) => ({ ...j, id: '', versionId: '', detections: [] }));

  const pool = async (work: (job: Job) => Promise<void>) => {
    const queue = [...jobs];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await work(job);
    };
    await Promise.all([worker(), worker(), worker()]);
  };
  const durationOf = (job: Job) => (job.video ?? job.review)?.durationSec ?? 0;

  // Phase A: upload, let the fake pipeline finish, swap in this video's own poster and clip.
  await pool(async (job) => {
    log(`seeding ${job.title}`);
    job.id = await seedPublishedVideo(admin, {
      title: job.title,
      section: 'customers',
      publish: false,
    });
    const review = await ok<ReviewPayload>(await admin.get(`/api/admin/videos/${job.id}/review`));
    job.versionId = review.version.id;
    job.detections = review.detections;
    const kicker = job.review
      ? 'Waiting for review'
      : job.video?.section === 'customers'
        ? `Customer story · ${job.video.customer}`
        : `Anonymised · ${job.video?.serviceLine}`;
    const art = (job.video ?? job.review)?.art;
    if (!art) throw new Error('no artwork');
    await replaceMedia(
      browser,
      internal,
      `videos/${job.id}/versions/${job.versionId}/`,
      { title: job.title, kicker, ...art },
      durationOf(job),
    );
  });

  // Phase B: real durations, so chapters later than the fixture's 10 s are accepted.
  sqlite(
    jobs
      .map(
        (j) =>
          `UPDATE video_versions SET duration_ms = ${durationOf(j) * 1000} WHERE id = ${q(j.versionId)};`,
      )
      .join('\n'),
  );

  // Phase C: summary, chapters, metadata, review decisions, publish.
  await pool(async (job) => {
    const { video, review } = job;
    const summary = (video ?? review)?.summary ?? '';
    const chapters = video
      ? video.chapters.map(([sec, title]) => ({ startMs: sec * 1000, title }))
      : [{ startMs: 0, title: 'Introduction' }];
    await ok(
      await admin.patch(`/api/admin/versions/${job.versionId}/analysis`, {
        data: { summary, chapters },
      }),
    );
    if (!video) return;
    await ok(
      await admin.patch(`/api/admin/videos/${job.id}`, {
        data: {
          description: DESCRIPTIONS[video.key] ?? null,
          serviceLineId: term(video.serviceLine),
          offerId: term(video.offer),
          useCaseIds: video.useCases.map(term),
          language: video.language,
        },
      }),
    );
    let first = true;
    for (const d of job.detections.filter((x) => x.status === 'pending')) {
      const customerId = ids.get(video.customer ?? '');
      const body =
        video.section === 'customers' && first && customerId
          ? { action: 'confirm', customerId }
          : { action: 'dismiss', reason: 'Generic on-screen text, not a customer.' };
      first = false;
      await post(`/api/admin/detections/${d.id}/resolve`, body);
    }
    await post(`/api/admin/videos/${job.id}/publish`, {
      section: video.section,
      ...(video.section === 'anonymised' ? { noCustomerConfirmed: true } : {}),
    });
  });
  await internal.dispose();

  // Phase D: transcripts (the fake AI writes one fixed sentence) and publication dates.
  for (const job of jobs) {
    if (job.review) {
      const transcript = REVIEW_TRANSCRIPTS[job.index] ?? [];
      writeTranscript(
        job.versionId,
        job.id,
        { durationSec: job.review.durationSec, transcript },
        true,
      );
    }
    if (job.video) {
      writeTranscript(job.versionId, job.id, job.video, false);
      const at = Date.now() - job.video.ageDays * DAY - 3_600_000;
      sqlite(
        `UPDATE videos SET published_at = ${at}, created_at = ${at - 2 * DAY}, updated_at = ${at} WHERE id = ${q(job.id)};`,
      );
    }
  }
  const seeded: Seeded[] = jobs.flatMap((j) =>
    j.video ? [{ video: j.video, id: j.id, versionId: j.versionId }] : [],
  );
  const waitingReview = jobs.flatMap((j) =>
    j.review ? [{ id: j.id, versionId: j.versionId, index: j.index }] : [],
  );

  return { seeded, waitingReview };
}

// ------------------------------------------------------------------------------------------------ screenings

interface Viewing {
  video: Seeded;
  /** Share of the video watched, 0 to 1. */
  fraction: number;
}

async function watch(token: string, email: string, viewings: Viewing[]): Promise<void> {
  const viewer = await newApi();
  const since = Date.now();
  await ok(await viewer.post(`/api/public/s/${token}/otp/request`, { data: { email } }));
  const code = await readCode(viewer, email, since);
  await ok(await viewer.post(`/api/public/s/${token}/otp/verify`, { data: { email, code } }));
  const send = async (videoId: string, type: string, positionMs: number, watchedDeltaMs: number) =>
    ok(
      await viewer.post(`/api/public/s/${token}/events`, {
        data: { videoId, type, positionMs, watchedDeltaMs },
      }),
    );
  for (const { video, fraction } of viewings) {
    const total = video.video.durationSec * 1000;
    await send(video.id, 'open', 0, 0);
    await send(video.id, 'play', 0, 0);
    const target = Math.round(total * fraction);
    let at = 0;
    while (at < target) {
      const step = Math.min(10_000, target - at);
      at += step;
      await send(video.id, fraction >= 0.95 && at >= target ? 'complete' : 'progress', at, step);
    }
  }
  await viewer.dispose();
}

interface Screening {
  id: string;
  token: string;
}

async function createScreening(
  api: APIRequestContext,
  body: Record<string, unknown>,
): Promise<Screening> {
  const res = await ok<{ id: string; url: string }>(
    await api.post('/api/shares', {
      data: { watermark: true, acknowledgeNamedCustomers: true, ...body },
    }),
  );
  return { id: res.id, token: res.url.split('/s/')[1] ?? '' };
}

// ------------------------------------------------------------------------------------------------ screenshots

const written: { file: string; bytes: number }[] = [];
const wanted = (name: string) => ONLY.size === 0 || ONLY.has(name);

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  // Lazy images far below the fold never load: only those inside the viewport must have.
  await page.waitForFunction(() =>
    [...document.images]
      .filter((img) => {
        const r = img.getBoundingClientRect();
        return (
          r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth
        );
      })
      .every((img) => img.complete && img.naturalWidth > 0),
  );
  await page.waitForTimeout(400);
}

/** JPEG, the highest quality that stays under 300 KB. Fails when the page still shows a fixture name. */
async function shot(page: Page, name: string, opts: { allow?: RegExp; streaming?: boolean } = {}) {
  if (opts.streaming) await page.waitForTimeout(400);
  else await settle(page);
  const text = await page.locator('body').innerText();
  const bad = /E2E Customer|ACME|Loading/.exec(text.replace(opts.allow ?? /(?!)/g, ''));
  if (bad) throw new Error(`${name}: the page still shows "${bad[0]}"`);
  for (const quality of [92, 86, 80, 74, 68, 60, 52]) {
    const buffer = await page.screenshot({ type: 'jpeg', quality });
    if (buffer.byteLength < MAX_BYTES || quality === 52) {
      if (buffer.byteLength >= MAX_BYTES) throw new Error(`${name}: ${buffer.byteLength} bytes`);
      const file = join(OUT, `${name}.jpg`);
      writeFileSync(file, buffer);
      written.push({ file: `docs/readme/${name}.jpg`, bytes: buffer.byteLength });
      log(`${name}.jpg ${Math.round(buffer.byteLength / 1024)} KB`);
      return;
    }
  }
}

async function open(
  browser: Browser,
  state: Awaited<ReturnType<APIRequestContext['storageState']>> | undefined,
  opts: {
    size?: { width: number; height: number };
    scheme?: 'light' | 'dark';
    mobile?: boolean;
  } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: BASE,
    ...(state ? { storageState: state } : {}),
    colorScheme: opts.scheme ?? 'light',
    reducedMotion: 'reduce',
    viewport: opts.size ?? DESKTOP,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { 'CF-Connecting-IP': nextIp() },
    ...(opts.mobile
      ? { deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { deviceScaleFactor: 1 }),
  });
  return { context, page: await context.newPage() };
}

/** Scrolls every scrolled container back to the top, so a form shot starts at its first section. */
async function toTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
  });
  await page.waitForTimeout(200);
}

async function viewerSignIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email address').fill(email);
  const api = await newApi();
  const since = Date.now();
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByRole('heading', { name: 'Enter your code' }).waitFor();
  const code = await readCode(api, email, since);
  await api.dispose();
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(code);
}

async function playAndWait(page: Page): Promise<void> {
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.waitFor({ timeout: 30_000 });
  await play.click();
  await page.waitForFunction(
    () => ((document.querySelector('video') as HTMLVideoElement | null)?.currentTime ?? 0) > 3,
    undefined,
    { timeout: 30_000 },
  );
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  // Only the screenshots: the banner, diagrams and videos in the same folder are not made here.
  for (const name of readdirSync(OUT)) if (name.endsWith('.jpg')) rmSync(join(OUT, name));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      stopServer();
      process.exit(1);
    });
  }
  log('starting the throwaway server (builds the web app first)');
  startServer();
  const browser = await chromium.launch();
  try {
    await waitForServer();

    const admin = await signInStaff('admin@mantu.com');
    const sofia = await signInStaff('sofia.rossi@mantu.com');
    const lucas = await signInStaff('lucas.martin@mantu.com');
    sqlite(
      [
        ['admin@mantu.com', 'Camille Laurent'],
        ['sofia.rossi@mantu.com', 'Sofia Rossi'],
        ['lucas.martin@mantu.com', 'Lucas Martin'],
      ]
        .map(
          ([email, name]) =>
            `UPDATE users SET name = ${q(name ?? '')} WHERE email = ${q(email ?? '')};`,
        )
        .join('\n'),
    );

    const { seeded, waitingReview } = await seedLibrary(admin, browser);
    const by = (key: string) => {
      const found = seeded.find((s) => s.video.key === key);
      if (!found) throw new Error(`no seeded video ${key}`);
      return found;
    };

    log('creating screenings and viewing activity');
    const invited = ['amelie.durand', 'tom.becker', 'priya.nair', 'hugo.lambert'].map(
      (n) => `${n}@example.com`,
    );
    const forwarded = 'elena.kovac@example.com';
    const northwind = await createScreening(sofia, {
      videoIds: [by('nw-invoice').id, by('nw-cloud').id, by('landing-zone').id],
      recipients: invited,
      title: 'Automation and cloud stories for the Northwind Freight board',
      message: 'Three short stories from similar programmes, in the order we discussed on Tuesday.',
      expiry: { kind: 'days', days: 30 },
    });
    await watch(northwind.token, invited[0] ?? '', [
      { video: by('nw-invoice'), fraction: 1 },
      { video: by('nw-cloud'), fraction: 0.7 },
      { video: by('landing-zone'), fraction: 0.3 },
    ]);
    await watch(northwind.token, invited[1] ?? '', [
      { video: by('nw-invoice'), fraction: 0.8 },
      { video: by('nw-cloud'), fraction: 1 },
    ]);
    await watch(northwind.token, invited[2] ?? '', [{ video: by('nw-invoice'), fraction: 0.45 }]);
    await watch(northwind.token, forwarded, [{ video: by('nw-invoice'), fraction: 0.25 }]);
    await watch(northwind.token, invited[3] ?? '', []);

    const helios = await createScreening(admin, {
      videoIds: [by('helios-forecast').id, by('helios-fr').id],
      recipients: ['marc.dupont@example.com', 'ines.moreau@example.com'],
      title: 'Helios Energy: forecasting and supervision',
      message: 'As promised after the steering committee.',
      expiry: { kind: 'days', days: 15 },
    });
    await watch(helios.token, 'marc.dupont@example.com', [
      { video: by('helios-forecast'), fraction: 1 },
      { video: by('helios-fr'), fraction: 0.55 },
    ]);
    const verdant = await createScreening(lucas, {
      videoIds: [by('verdant-fr').id, by('rapprochement').id],
      recipients: ['nadia.benali@example.com'],
      title: 'Verdant Foods : données de la chaîne et rapprochement des factures',
      expiry: { kind: 'days', days: 7 },
    });
    await watch(verdant.token, 'nadia.benali@example.com', [
      { video: by('verdant-fr'), fraction: 0.9 },
    ]);
    const atlas = await createScreening(sofia, {
      videoIds: [by('atlas-cloud').id, by('landing-zone').id],
      recipients: ['jonas.weber@example.com'],
      title: 'Atlas Retail Bank: migration to the cloud',
      expiry: { kind: 'never' },
    });
    const revoked = await createScreening(lucas, {
      videoIds: [by('fraud').id, by('service-desk').id],
      recipients: ['olivia.park@example.com'],
      title: 'Fraud and service desk overview',
      expiry: { kind: 'days', days: 30 },
    });
    await ok(await lucas.post(`/api/shares/${revoked.id}/revoke`));
    // Stagger the creation dates so "My screenings" and the audit log do not all read "just now".
    sqlite(
      [northwind, helios, verdant, atlas]
        .map(
          (s, i) =>
            `UPDATE shares SET created_at = ${Date.now() - (i + 1) * 2 * DAY} WHERE id = ${q(s.id)};`,
        )
        .join('\n'),
    );

    const adminState = await admin.storageState();
    const memberState = await sofia.storageState();
    const reel = [by('nw-invoice').id, by('nw-cloud').id, by('landing-zone').id];

    // ---- library
    if (wanted('library-light') || wanted('library-dark')) {
      for (const scheme of ['light', 'dark'] as const) {
        if (!wanted(`library-${scheme}`)) continue;
        const { context, page } = await open(browser, memberState, {
          scheme,
          size: { width: 1440, height: 1400 },
        });
        await page.goto('/');
        await page.getByRole('heading', { level: 2, name: 'Anonymised' }).waitFor();
        await shot(page, `library-${scheme}`);
        await context.close();
      }
    }
    if (wanted('mobile-library')) {
      const { context, page } = await open(browser, memberState, { size: MOBILE, mobile: true });
      await page.goto('/');
      await page.getByRole('heading', { level: 2, name: 'Anonymised' }).waitFor();
      await shot(page, 'mobile-library');
      await context.close();
    }
    if (wanted('video-page')) {
      const { context, page } = await open(browser, memberState, {
        size: { width: 1440, height: 1000 },
      });
      await page.goto(`/videos/${by('nw-invoice').id}`);
      await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 30_000 });
      await shot(page, 'video-page');
      await context.close();
    }
    if (wanted('search')) {
      const { context, page } = await open(browser, memberState);
      await page.goto('/search?q=cloud+migration');
      await page.getByRole('article').first().waitFor();
      await shot(page, 'search');
      await context.close();
    }
    if (wanted('customers')) {
      const { context, page } = await open(browser, memberState, {
        size: { width: 1440, height: 520 },
      });
      await page.goto('/customers');
      await page.getByRole('heading', { level: 1, name: 'Customers' }).waitFor();
      await shot(page, 'customers');
      await context.close();
    }

    // ---- share builder and the named-customer alert
    if (wanted('share-builder') || wanted('named-customer-alert')) {
      const { context, page } = await open(browser, memberState, {
        size: { width: 1440, height: 1000 },
      });
      await context.addInitScript((ids) => {
        if (!sessionStorage.getItem('vision.reel'))
          sessionStorage.setItem('vision.reel', JSON.stringify(ids));
      }, reel);
      await page.goto('/screenings/new');
      await page.getByRole('heading', { level: 1, name: 'New screening' }).waitFor();
      const recipients = page.getByLabel('Add recipients');
      await recipients.fill('amelie.durand@example.com, tom.becker@example.com');
      await recipients.press('Enter');
      await page
        .getByLabel('Message (optional)')
        .fill('Three short stories from similar programmes, in the order we discussed.');
      await page.getByRole('radio', { name: '30 days' }).check();
      await toTop(page);
      if (wanted('share-builder')) await shot(page, 'share-builder');
      if (wanted('named-customer-alert')) {
        await page.getByRole('button', { name: 'Create screening' }).last().click();
        const dialog = page.getByRole('dialog', { name: 'This screening names customers' });
        await dialog.waitFor();
        await dialog.getByRole('checkbox').check();
        await shot(page, 'named-customer-alert');
      }
      await context.close();
    }

    // ---- viewer
    if (wanted('viewer-landing') || wanted('viewer-verify-code') || wanted('viewer-room')) {
      const { context, page } = await open(browser, undefined);
      await page.goto(`/s/${northwind.token}`);
      await page.getByLabel('Email address').waitFor();
      await shot(page, 'viewer-landing');
      await page.getByLabel('Email address').fill(invited[0] ?? '');
      await page.getByRole('button', { name: 'Send code' }).click();
      await page.getByRole('heading', { name: 'Enter your code' }).waitFor();
      await page.getByLabel('Digit 1 of 6').click();
      await page.keyboard.type('48');
      await shot(page, 'viewer-verify-code');
      await page.getByRole('button', { name: 'Use a different email' }).click();
      await viewerSignIn(page, invited[0] ?? '');
      await playAndWait(page);
      await page.getByTestId('watermark').waitFor();
      await page.mouse.move(500, 380);
      await page.mouse.move(520, 400);
      await shot(page, 'viewer-room', { streaming: true });
      await context.close();
    }
    if (wanted('mobile-viewer-room')) {
      const { context, page } = await open(browser, undefined, { size: MOBILE, mobile: true });
      await page.goto(`/s/${northwind.token}`);
      await page.getByLabel('Email address').waitFor();
      await viewerSignIn(page, invited[1] ?? '');
      await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 30_000 });
      await shot(page, 'mobile-viewer-room');
      await context.close();
    }

    // ---- a short film of the real viewer flow, for the README
    if (wanted('viewer-room-gif')) {
      const video = join(tmpdir(), `vision-showcase-video-${process.pid}`);
      const context = await browser.newContext({
        baseURL: BASE,
        colorScheme: 'light',
        reducedMotion: 'reduce',
        viewport: DESKTOP,
        ignoreHTTPSErrors: true,
        extraHTTPHeaders: { 'CF-Connecting-IP': nextIp() },
        recordVideo: { dir: video, size: { width: 960, height: 600 } },
      });
      const page = await context.newPage();
      const email = invited[2] ?? '';
      await page.goto(`/s/${northwind.token}`);
      await page.getByLabel('Email address').waitFor();
      await page.waitForTimeout(1500);
      await page.getByLabel('Email address').pressSequentially(email, { delay: 45 });
      const api = await newApi();
      const since = Date.now();
      await page.getByRole('button', { name: 'Send code' }).click();
      await page.getByRole('heading', { name: 'Enter your code' }).waitFor();
      const code = await readCode(api, email, since);
      await api.dispose();
      await page.waitForTimeout(800);
      await page.getByLabel('Digit 1 of 6').click();
      await page.keyboard.type(code, { delay: 140 });
      await playAndWait(page);
      await page.mouse.move(500, 380);
      await page.waitForTimeout(4500);
      await context.close();
      const webm = readdirSync(video).find((n) => n.endsWith('.webm'));
      if (!webm) throw new Error('no video was recorded');
      const input = join(video, webm);
      const palette = join(video, 'palette.png');
      const gif = join(OUT, 'viewer-room.gif');
      const filters = 'fps=8,scale=760:-1:flags=lanczos';
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        input,
        '-vf',
        `${filters},palettegen=max_colors=96`,
        palette,
      ]);
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        input,
        '-i',
        palette,
        '-lavfi',
        `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4`,
        gif,
      ]);
      rmSync(video, { recursive: true, force: true });
      log('viewer-room.gif');
    }

    // ---- staff: screening detail and admin
    if (wanted('screening-detail')) {
      const { context, page } = await open(browser, memberState, {
        size: { width: 1440, height: 1100 },
      });
      await page.goto(`/screenings/${northwind.id}`);
      await page.getByRole('table', { name: 'Viewers' }).waitFor();
      await shot(page, 'screening-detail');
      await context.close();
    }
    if (wanted('admin-dashboard')) {
      const { context, page } = await open(browser, adminState, {
        size: { width: 1440, height: 1000 },
      });
      await page.goto('/admin');
      await page.getByRole('heading', { name: 'Recent activity' }).waitFor();
      await shot(page, 'admin-dashboard');
      await context.close();
    }
    if (wanted('review-detections')) {
      const target = waitingReview[0];
      if (!target) throw new Error('no video waiting for review');
      const { context, page } = await open(browser, adminState, {
        size: { width: 1440, height: 1100 },
      });
      await page.goto(`/admin/review/${target.id}`);
      await page.getByTestId('detection').first().waitFor();
      await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 30_000 });
      await shot(page, 'review-detections', { allow: /ACME Logistics/g });
      await context.close();
    }
    if (wanted('analytics')) {
      const { context, page } = await open(browser, adminState, {
        size: { width: 1440, height: 1000 },
      });
      await page.goto('/admin/analytics');
      await page.getByRole('region', { name: 'Recent forwards' }).waitFor();
      await shot(page, 'analytics');
      await context.close();
    }
    if (wanted('audit-log')) {
      const { context, page } = await open(browser, adminState);
      await page.goto('/admin/audit');
      await page.getByRole('region', { name: 'Audit entries' }).waitFor();
      await shot(page, 'audit-log');
      await context.close();
    }

    // ---- more pages for the feature tour
    const simple: [name: string, path: string, state: typeof adminState, height?: number][] = [
      ['screenings-list', '/screenings', memberState, 520],
      ['admin-videos', '/admin/videos', adminState, 1000],
      ['admin-all-screenings', '/admin/screenings', adminState, 760],
      ['admin-settings', '/admin/settings?tab=customers', adminState, 800],
      ['admin-users', '/admin/users', adminState, 620],
      ['viewer-privacy', `/s/${northwind.token}/privacy`, undefined as never],
    ];
    for (const [name, path, state, height] of simple) {
      if (!wanted(name)) continue;
      const { context, page } = await open(browser, state, {
        size: { width: 1440, height: height ?? 900 },
      });
      await page.goto(path);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      await shot(page, name);
      await context.close();
    }
    if (wanted('customer-page')) {
      const list = await ok<{ items: { id: string; name: string }[] }>(
        await admin.get('/api/library/customers'),
      );
      const northwindId = list.items.find((c) => c.name === 'Northwind Freight')?.id;
      const { context, page } = await open(browser, memberState);
      await page.goto(`/customers/${northwindId}`);
      await page.getByRole('article').first().waitFor();
      await shot(page, 'customer-page');
      await context.close();
    }
    if (wanted('video-page-dark')) {
      const { context, page } = await open(browser, memberState, {
        scheme: 'dark',
        size: { width: 1440, height: 1000 },
      });
      await page.goto(`/videos/${by('helios-forecast').id}`);
      await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 30_000 });
      await shot(page, 'video-page-dark');
      await context.close();
    }

    await Promise.all([admin.dispose(), sofia.dispose(), lucas.dispose()]);
    log(`wrote ${written.length} screenshots to docs/readme`);
    for (const w of written) console.log(`${w.file}\t${(w.bytes / 1024).toFixed(0)} KB`);
  } finally {
    await browser.close();
    stopServer();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  stopServer();
  process.exit(1);
});
