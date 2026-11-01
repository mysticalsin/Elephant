# Vision MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Vision — Mantu's secure video library with AI understanding and tracked, branded share links — end to end on Cloudflare, portable to Azure.

**Architecture:** One Cloudflare Worker (Hono API + React SPA static assets + a Workflow class + a Container class) over D1, R2 and Vectorize, plus one Python media container (ffmpeg, PySceneDetect, RapidOCR). Domain logic lives in `packages/core` behind ports; Cloudflare specifics live only in adapters. Video plays as HLS through the Worker with short-lived signed grants.

**Tech Stack:** TypeScript (strict), npm workspaces, Hono, Drizzle ORM (D1/sqlite), zod, Vitest + `@cloudflare/vitest-pool-workers`, React 19 + Vite + React Router + TanStack Query + Tailwind CSS v4 + Radix UI + lucide-react + hls.js, Playwright + axe-core, Python 3.12 + FastAPI + uvicorn + scenedetect + rapidocr-onnxruntime + imagehash + pytest, Wrangler 4, `@cloudflare/containers`.

**Spec:** `docs/specs/2026-10-31-vision-design.md` (read it before any task; section numbers below refer to it).

## Global Constraints

- Product name: **Vision**. Share links are called **Screenings** in UI copy. Sections: **Customers** and **Anonymised** (British spelling, as in the spec).
- Cloudflare only for this phase; no third-party services. D1, R2 and Containers created with `eu` jurisdiction.
- No platform import (`cloudflare:*`, `@cloudflare/*`, `env.*` bindings) inside `packages/core`. Adapters only.
- Roles: `admin`, `member` (staff); external `viewer`. Every `/api/admin/*` route requires `admin`, enforced server-side.
- Staff sign-in: email OTP, domain must be in `allowed_domains` (seed `mantu.com`, `amaris.com`). Bootstrap admin email from env `BOOTSTRAP_ADMIN_EMAIL`.
- OTP: 6 digits, 10-minute expiry, 5 attempts max, stored as HMAC-SHA256 with `OTP_PEPPER`, constant-time compare. Rate limits: 5 OTP requests / 15 min per email, 20 / 15 min per IP /24.
- Cookies: staff `__Host-vision_session`, viewer `__Host-vision_viewer`; `HttpOnly; Secure; SameSite=Lax; Path=/`. Staff idle timeout 8 h, absolute 7 days. Viewer session = min(share expiry, 7 days).
- Share tokens: 128-bit random, base64url, stored as SHA-256 hash. Expiry choices: 7, 15, 30 days, custom date, never.
- Playback grants: HMAC-SHA256 (`PLAYBACK_SECRET`), TTL 5 min for hls.js, refreshed by the player; native-HLS fallback TTL = duration + 30 min.
- Uploads: multipart through the Worker, part size 50 MiB, max file 10 GiB; allowed final-cut types `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`; ffprobe must confirm a video stream.
- HLS ladder: 1080p (5 Mbps), 720p (2.8 Mbps), 480p (1.2 Mbps), H.264 + AAC 128k, 6 s segments, never upscale. Keyframes capped at 60.
- Embeddings: 1024 dimensions (bge-m3), cosine.
- Retention defaults: OTP 24 h, view events 24 months, audit log 24 months.
- Security headers on every response: CSP without inline script, HSTS, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, Permissions-Policy; `Referrer-Policy: no-referrer` on `/s/*` and `/api/public/*`.
- State-changing requests require header `X-Vision-Request: 1` and same-origin `Origin`.
- Brand (spec §9): Space Grotesk; Purple `#6600AE`, Dark Purple `#2B0058`, Yellow `#F8F060` (never as text on light), Mantu Black `#17121A`, Purple `#7F00DA`, Deep Gray `#3D3C3E`, Gray `#D6D6D6`, Light bg `#F4F1F6`. No stock photography. WCAG 2.2 AA.
- IDs: ULID strings. Times: integer epoch milliseconds.
- npm cache must be project-local: `npm_config_cache=.cache/npm`; Wrangler logs `WRANGLER_LOG_PATH=.cache/wrangler`.

## Review Focus

1. **Interrupted large upload** (network drops mid-way through a 2 GB file): uploading resumes and only sends missing parts; no orphan video. Test in Task 7 and Task 23.
2. **Video with no speech or no on-screen text** (music-only explainer): pipeline still completes and reaches `needs_review`; video cannot enter Anonymised without an explicit admin "no customer named" confirmation. Test in Task 12 and Task 13.
3. **Viewer on iPhone Safari**: playback works (hls.js via ManagedMediaSource, or native HLS with long grant) and doesn't stop after 5 minutes. Test in Task 19.
4. **Viewer email typed with different case or spaces** (`  Jane@Client.COM `): same viewer, same stats, not counted as a forward. Test in Task 16.
5. **Expiry boundary**: a screening expiring at T is watchable at T−1 s and returns the "ended" state at T, on page load and on every API call including segment grants. Test in Task 15 and Task 16.

---

## Phase A — Foundation

### Task 1: Monorepo scaffold

**Files:**
- Create: `package.json` (workspaces `apps/*`, `packages/*`), `tsconfig.base.json`, `.gitignore`, `.npmrc` (`cache=.cache/npm`), `.editorconfig`, `eslint.config.js`, `.prettierrc`, `README.md`
- Create: `packages/core/{package.json,tsconfig.json,src/index.ts}`, `packages/db/…`, `packages/cf/…`, `apps/api/…`, `apps/web/…` (empty package shells)
- Test: `packages/core/src/index.test.ts`

**Interfaces:** Produces npm scripts at root: `typecheck`, `lint`, `test`, `build`, `dev`, `e2e`, `deploy`.

- [ ] Step 1: Write `index.test.ts` asserting `VERSION` export equals root `package.json` version.
- [ ] Step 2: Run `npm test -w packages/core` → FAIL (`VERSION` not exported).
- [ ] Step 3: Scaffold workspaces; TS `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; export `VERSION`.
- [ ] Step 4: Run `npm install && npm run typecheck && npm test` → all PASS.
- [ ] Step 5: Commit `chore: scaffold Vision monorepo`.

### Task 2: Core domain types, schemas and authorization policy

**Files:**
- Create: `packages/core/src/ids.ts`, `errors.ts`, `schemas/*.ts` (auth, video, taxonomy, share, viewer, events), `authz.ts`, `ports.ts`
- Test: `packages/core/src/authz.test.ts`, `schemas.test.ts`

**Interfaces (Produces):**
- `newId(): string` (ULID), `normalizeEmail(s: string): string` (trim + lowercase), `emailDomain(email): string`
- `class AppError { code: 'unauthenticated'|'forbidden'|'not_found'|'conflict'|'validation'|'rate_limited'|'gone'; status; details? }`
- `type Role = 'admin'|'member'`; `type Action` union: `video.read_published`, `video.read_unpublished`, `video.write`, `source.read`, `source.write`, `taxonomy.write`, `user.manage`, `share.create`, `share.read_own`, `share.read_all`, `share.revoke_own`, `share.revoke_any`, `audit.read`, `privacy.manage`, `settings.write`
- `can(role: Role, action: Action): boolean`; `assertCan(role, action): void` (throws `forbidden`)
- `ports.ts` interfaces: `Clock { now(): number }`, `Mailer { send(msg: {to; subject; html; text}): Promise<void> }`, `Storage` (see Task 7), `Ai` (Task 10), `MediaJobs` (Task 9), `SearchIndex` (Task 14), `Workflow { start(versionId): Promise<string> }`, `RateLimiter` (Task 5)
- zod schemas exported per route body (names `CreateShareBody`, `VerifyOtpBody`, etc.) shared by API and web.

- [ ] Step 1: Write `authz.test.ts`: table-driven over every `Action` — member allowed exactly `video.read_published, share.create, share.read_own, share.revoke_own`; admin allowed all.
- [ ] Step 2: Write `schemas.test.ts`: `normalizeEmail('  Jane@Client.COM ') === 'jane@client.com'`; `CreateShareBody` rejects 0 videos, >20 videos, >50 recipients, invalid email, expiry in the past; accepts `expiry: {kind:'never'}`.
- [ ] Step 3: Run → FAIL. Step 4: Implement. Step 5: Run → PASS. Step 6: Commit `feat(core): domain types, schemas, authz policy`.

### Task 3: Database schema, migrations and repositories

**Files:**
- Create: `packages/db/src/schema.ts` (Drizzle sqlite-core, all tables in spec appendix below), `packages/db/migrations/0001_init.sql` (generated by drizzle-kit) + `0002_fts.sql` (hand-written FTS5 `search_fts` external-content table + triggers), `packages/db/src/repos/*.ts`, `packages/db/src/client.ts`, `packages/db/drizzle.config.ts`
- Test: `packages/db/test/repos.test.ts` (vitest-pool-workers with D1 binding, migrations applied in `setup`)

**Tables:** `users, allowed_domains, sessions, otp_challenges, rate_limits, taxonomy_terms, customers, ignored_orgs, videos, video_customers, video_use_cases, video_versions, video_analysis, detections, source_files, uploads, shares, share_items, share_recipients, viewers, viewer_sessions, view_events, view_stats, notifications, audit_log, settings, search_chunks, dev_outbox`. Columns as listed in the plan appendix.

**Interfaces (Produces):** `createDb(d1: D1Database): Db`; repositories as plain functions taking `db` first, e.g. `users.findByEmail(db, email)`, `videos.listPublished(db, filter: LibraryFilter, cursor?)`, `shares.findByTokenHash(db, hash)`, `stats.upsertViewStat(db, key, delta)`. Every list function takes an explicit scope argument (never unscoped).

- [ ] Step 1: Write tests: unique `users.email`; `video_customers` cascade on video delete; `listPublished` never returns `status != 'published'`; FTS: inserting a `search_chunks` row makes it matchable via `search_fts MATCH 'invoice'`; `upsertViewStat` accumulates `watched_ms` and keeps max `max_position_ms`.
- [ ] Step 2: Run → FAIL. Step 3: Implement schema, generate migration, write FTS migration, repos. Step 4: Run → PASS.
- [ ] Step 5: Commit `feat(db): schema, migrations, repositories`.

### Task 4: API skeleton, security middleware and Worker wiring

**Files:**
- Create: `apps/api/src/app.ts` (`createApp(deps: AppDeps): Hono`), `src/middleware/{security-headers,csrf,errors,context,auth}.ts`, `src/worker.ts` (Worker entry: builds deps from `env`, exports `default`, `VisionMedia`, `ProcessVideoWorkflow`, `scheduled`), `src/node.ts` (Node entry, compiles only), `apps/api/wrangler.jsonc`, `apps/api/vitest.config.ts`
- Test: `apps/api/test/security.test.ts`

**wrangler.jsonc bindings:** `DB` (D1 `vision`), `BUCKET` (R2 `vision-media`, jurisdiction `eu`), `VECTORS` (Vectorize `vision-chunks`), `AI`, `PROCESS_VIDEO` (Workflow → `ProcessVideoWorkflow`), `MEDIA` (Container class `VisionMedia`, instance type `standard-3`, max instances 3), `assets` (`../web/dist`, SPA fallback, `run_worker_first: ["/api/*", "/internal/*"]`), cron `0 3 * * *`, vars `ENVIRONMENT`, `APP_ORIGIN`, `AI_PROVIDER` (`workers-ai`|`fake`), `MAILER` (`dev-outbox`|`cloudflare`|`disabled`), `MEDIA_PROVIDER` (`container`|`fake`); secrets `OTP_PEPPER`, `SESSION_PEPPER`, `PLAYBACK_SECRET`, `MEDIA_SECRET`, `BOOTSTRAP_ADMIN_EMAIL`.

**Interfaces (Produces):** `AppDeps = { db, storage, ai, mailer, media, search, workflow, rateLimiter, clock, config }`; Hono context vars `c.var.user?: {id, email, role}`, `c.var.viewer?: {id, shareId, email}`, `c.var.ipPrefix`.

- [ ] Step 1: Write tests: every response has the headers listed in Global Constraints; `/s/abc` and `/api/public/x` have `Referrer-Policy: no-referrer`; `POST /api/auth/signout` without `X-Vision-Request` → 403; with cross-origin `Origin` → 403; unknown `/api/x` → 404 JSON `{error:{code:'not_found'}}`; thrown `AppError('forbidden')` → 403 JSON with no stack.
- [ ] Step 2: FAIL → Step 3: implement → Step 4: PASS; `npx tsc -p apps/api` passes for `node.ts`.
- [ ] Step 5: Commit `feat(api): app skeleton, security middleware, worker wiring`.

### Task 5: Rate limiter, OTP service, mailer and email templates

**Files:**
- Create: `packages/core/src/otp.ts`, `packages/core/src/rate-limit.ts`, `packages/core/src/emails/{layout,staff-code,viewer-code,share-invite,forward-notice}.ts`, `packages/cf/src/mailer/{dev-outbox,cloudflare-email,disabled}.ts`, `packages/db/src/rate-limiter.ts`
- Test: `packages/core/src/otp.test.ts`, `packages/db/test/rate-limiter.test.ts`, `packages/core/src/emails/emails.test.ts`

**Interfaces (Produces):**
- `RateLimiter.hit(key: string, limit: number, windowMs: number): Promise<{allowed: boolean; retryAfterMs: number}>`
- `issueOtp(deps, {purpose: 'staff'|'viewer', email, shareId?}): Promise<{code: string; challengeId: string}>`; `verifyOtp(deps, {purpose, email, shareId?, code}): Promise<'ok'|'invalid'|'expired'|'locked'>`
- Email templates return `{subject, html, text}`; table-based HTML, inline styles, Mantu palette, no remote images except the logo at `${APP_ORIGIN}/brand/logo-email.png`, plain-text twin.

- [ ] Step 1: Tests: code is 6 digits; stored value ≠ code; wrong code 5× → `locked` and correct code then still `locked`; after 10 min → `expired`; a consumed code can't be reused; new issue invalidates previous challenge for same email/purpose; limiter allows 5 then denies with `retryAfterMs > 0`; templates escape HTML in sender name/message (`<script>` appears escaped).
- [ ] Step 2: FAIL → Step 3: implement (`crypto.subtle` HMAC, timing-safe compare via `crypto.subtle.timingSafeEqual` where available else constant loop) → Step 4: PASS.
- [ ] Step 5: Commit `feat: otp, rate limiting, mailer adapters, branded emails`.

### Task 6: Staff authentication and sessions

**Files:**
- Create: `apps/api/src/routes/auth.ts`, `apps/api/src/middleware/auth.ts` (`requireUser`, `requireAdmin`), `packages/core/src/sessions.ts`, `apps/api/scripts/admin-signin-link.ts` (prints a single-use sign-in URL for an admin by inserting a hashed token via `wrangler d1 execute --remote`), `apps/api/src/routes/dev.ts` (`GET /api/dev/outbox`, only when `ENVIRONMENT=development`)
- Test: `apps/api/test/auth.test.ts`

**Routes:** `POST /api/auth/otp/request {email}` → always `202 {ok:true}`; `POST /api/auth/otp/verify {email, code}` → sets cookie, `200 {user}`; `GET /api/auth/link/:token` (single-use admin link, 15 min) → sets cookie, redirects `/`; `POST /api/auth/signout`; `GET /api/me`.

**Interfaces (Produces):** `createSession(deps, userId, meta) → {cookieValue}`, `resolveSession(deps, cookieValue) → {user}|null` (enforces idle 8 h / absolute 7 d, slides `last_seen_at` at most once per 5 min).

- [ ] Step 1: Tests: email outside allowed domains → 202 and no outbox entry; unknown-but-allowed email → user created as `member` on first verify; `BOOTSTRAP_ADMIN_EMAIL` becomes `admin` on first verify; response bodies and timing class identical for allowed/disallowed (assert same JSON); 6th request in window → 429; session cookie has `__Host-` prefix and flags; expired session → 401; signout deletes session row; admin link works once, second use → 410.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(api): staff email-otp auth and sessions`.

## Phase B — Media and AI

### Task 7: Storage port, R2 adapter and multipart uploads

**Files:**
- Create: `packages/cf/src/storage/r2.ts`, `apps/api/src/routes/admin-uploads.ts`, `apps/api/src/routes/admin-sources.ts`
- Test: `apps/api/test/uploads.test.ts`

**Interfaces (Produces):** `Storage { put(key, body, {contentType}); get(key, {range?}): Promise<{body: ReadableStream; size; contentType; etag} | null>; head(key); delete(key); deletePrefix(prefix); list(prefix); createMultipart(key, contentType): Promise<string /*uploadId*/>; uploadPart(key, uploadId, n, body): Promise<{etag}>; completeMultipart(key, uploadId, parts); abortMultipart(key, uploadId) }`.

**Keys:** `videos/{videoId}/versions/{versionId}/source/{safeName}`, `…/hls/{1080p|720p|480p}/…`, `…/poster.jpg`, `…/frames/{n}.jpg`, `…/audio/{n}.mp3`, `…/analysis/media.json`, `sources/{videoId}/{sourceId}/{safeName}`.

**Routes (admin):** `POST /api/admin/uploads {kind:'final'|'source', filename, size, contentType, videoId?}` → `{uploadId, partSize: 52428800, partCount}`; `PUT /api/admin/uploads/:id/parts/:n` (raw body, ≤ partSize); `GET /api/admin/uploads/:id` → `{uploadedParts: number[]}` (resume); `POST /api/admin/uploads/:id/complete` → for `final`: creates video (+ version) or new version, starts workflow, returns `{videoId, versionId}`; for `source`: creates `source_files` row. `DELETE /api/admin/uploads/:id`. `GET /api/admin/sources/:id/download` streams with `Content-Disposition: attachment`.

- [ ] Step 1: Tests: member → 403 on every route; size > 10 GiB → 400; disallowed content type for `final` → 400 (any type allowed for `source`); part larger than partSize → 413; `GET` after uploading parts 1 and 3 returns `[1,3]` (resume, Review Focus #1); complete with missing part → 409; abort removes upload row; source download sets attachment header and is admin-only.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat: r2 storage and resumable multipart uploads`.

### Task 8: Python media service

**Files:**
- Create: `services/media/pyproject.toml`, `services/media/Dockerfile` (python:3.12-slim + ffmpeg), `services/media/vision_media/{app.py,job.py,probe.py,transcode.py,keyframes.py,ocr.py,storage.py,checkpoints.py}`, `services/media/tests/{conftest.py,test_probe.py,test_transcode.py,test_keyframes.py,test_ocr.py,test_job.py}`, `services/media/tests/fixtures/make_fixture.sh`

**HTTP API (container port 8080):** `POST /jobs {jobId, versionId, sourceKey, outputPrefix, storageBaseUrl, token}` → `202`; `GET /jobs/{jobId}` → `{state:'running'|'done'|'failed'|'unknown', phase, error?}`; `GET /healthz`.

**Job phases (each writes a checkpoint marker `…/analysis/.done-{phase}` and skips if present):** `probe` → `transcode` (ladder per Global Constraints, poster at 10% of duration) → `audio` (16 kHz mono mp3, 10-min chunks) → `keyframes` (AdaptiveDetector + one per 10 s fallback, phash dedupe distance ≤ 6, cap 60, JPEG q85 1280w) → `ocr` (RapidOCR per frame: text, confidence, box) → writes `analysis/media.json`: `{durationMs, width, height, hasAudio, renditions[], posterKey, audioChunks:[{key,startMs,endMs}], frames:[{key, ms, ocr:[{text, conf}]}]}`.

**Storage client:** `GET/PUT {storageBaseUrl}/internal/storage/{key}` with `Authorization: Bearer {token}`.

- [ ] Step 1: `make_fixture.sh` builds a 40 s 1080p fixture: `testsrc2` with `drawtext` "ACME Logistics — Invoice Automation" for 0–10 s and "Quarterly results" 20–30 s, plus macOS `say` narration "This demo shows how ACME Logistics automated invoice matching" (falls back to a sine tone when `say` is missing). Commit the generated mp4 (< 3 MB).
- [ ] Step 2: Tests: probe rejects a text file renamed `.mp4`; transcode of the fixture yields 3 renditions + master playlist and no rendition above source height (720p source → no 1080p); keyframes ≤ 60 and ≥ 3 for fixture; OCR finds `ACME` in a frame between 0–10 s; job rerun after deleting only `transcode` outputs re-runs transcode and skips probe (checkpoints); job with local fake storage server ends `done` and writes `media.json` matching the shape above; music-only input (no speech) still `done` (Review Focus #2).
- [ ] Step 3: Run `cd services/media && .venv/bin/pytest -q` → FAIL. Step 4: implement. Step 5: PASS. Step 6: `docker build services/media` succeeds (requires Docker Desktop running). Step 7: Commit `feat(media): ffmpeg/ocr media service`.

### Task 9: Internal storage endpoints and media job adapter

**Files:**
- Create: `packages/core/src/media-token.ts`, `apps/api/src/routes/internal-storage.ts`, `packages/cf/src/media/container.ts` (`export class VisionMedia extends Container { defaultPort = 8080; sleepAfter = '15m' }` + `ContainerMediaJobs`), `packages/cf/src/media/fake.ts` (copies a pre-built HLS fixture tree into the version prefix and writes a canned `media.json`)
- Test: `apps/api/test/internal-storage.test.ts`, `packages/core/src/media-token.test.ts`

**Interfaces (Produces):** `MediaJobs { start(job: {jobId, versionId, sourceKey, outputPrefix}): Promise<void>; status(jobId): Promise<{state, phase?, error?}> }`; `signMediaToken({prefix, sourceKey, exp}) / verifyMediaToken(token, key, method)`: GET allowed for `sourceKey` and keys under `prefix`; PUT only under `prefix`; TTL 6 h.

- [ ] Step 1: Tests: token for prefix A cannot GET/PUT under prefix B; cannot PUT `sourceKey`; expired token → 401; tampered → 401; PUT body > 100 MiB → 413.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat: media job adapter and scoped internal storage`.

### Task 10: AI port, Workers AI adapter and fake adapter

**Files:**
- Create: `packages/core/src/ai/{types.ts,prompts.ts,analysis-schema.ts}`, `packages/cf/src/ai/workers-ai.ts`, `packages/cf/src/ai/fake.ts`, `packages/cf/src/ai/models.ts` (model IDs as constants; verify each with `npx wrangler ai models` before use: `@cf/openai/whisper-large-v3-turbo`, `@cf/baai/bge-m3`, plus one vision-capable instruct model with JSON output — record the chosen ID and the date verified in a comment)
- Test: `packages/core/src/ai/analysis-schema.test.ts`, `packages/cf/test/workers-ai.test.ts` (mocked `AI.run`)

**Interfaces (Produces):**
- `Ai.transcribe(audio: ArrayBuffer, startMs: number): Promise<{language: string; segments: {startMs; endMs; text}[]}>`
- `Ai.analyze(input: {transcript: string /* "[mm:ss] text" lines */; screenText: {ms; text}[]; frames: {ms; jpeg: ArrayBuffer}[] /* ≤ 4 */; vocab: {serviceLines: string[]; offers: string[]; useCases: string[]}}): Promise<Analysis>`
- `Analysis = {title: string; summary: string /* ≤ 600 chars */; chapters: {startMs; title}[]; language: 'en'|'fr'|string; serviceLine: string|null; offer: string|null; useCases: string[]; newTermSuggestions: {kind; name}[]; organizations: {name; source: 'speech'|'screen'; ms: number; isLikelyCustomer: boolean}[]}`
- `Ai.embed(texts: string[]): Promise<number[][]>` (1024-d)
- Prompt rules: answer only from given content; never invent organisations; choose vocab values exactly or `null`.

- [ ] Step 1: Tests: schema rejects chapters with negative ms, summary > 600, unknown vocab value is coerced to `null` and moved to `newTermSuggestions`; adapter retries once on invalid JSON then throws `AppError('validation')`; embed batches ≤ 100 texts per call and returns 1024-length vectors; fake adapter is deterministic.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(ai): ai port with workers-ai and fake adapters`.

### Task 11: Customer detection

**Files:**
- Create: `packages/core/src/detection/{normalize.ts,match.ts,detect.ts}`
- Test: `packages/core/src/detection/detect.test.ts`

**Interfaces (Produces):** `detectCustomers(input: {transcript: {startMs; text}[]; screen: {ms; text; frameKey}[]; llmOrgs: Analysis['organizations']; customers: {id; name; aliases: string[]}[]; ignored: string[] /* normalized */}): Detection[]` where `Detection = {text; normalized; matchedCustomerId: string|null; source: 'speech'|'screen'|'llm'; ms; frameKey: string|null; confidence: number}`; `normalizeOrg(s)`: NFKD, strip accents, lowercase, remove legal suffixes (`sa, sas, gmbh, ltd, inc, plc, group, groupe`), collapse spaces.

**Algorithm:** slide token windows (1–5 tokens) over each text, Jaro-Winkler ≥ 0.92 against each normalized name/alias (exact match required for names ≤ 3 chars); add every `llmOrgs` entry with `isLikelyCustomer` true not in `ignored`; drop anything in `ignored`; dedupe by (normalized, matchedCustomerId) keeping earliest ms.

- [ ] Step 1: Tests: "Société Générale" alias "SocGen" matched from transcript "socgen" and screen "SOCIÉTÉ GÉNÉRALE SA"; "Microsoft Azure" in ignored → no detection; "ACME Logistics" with no customer list but LLM org likely-customer → detection with `matchedCustomerId: null`; short alias "BNP" does not match "bnpx"; "Total" customer matched in screen text "TOTAL" but common phrase "total cost" still produces a detection (fail closed) with confidence < 0.6; empty inputs → `[]`.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(core): fail-closed customer detection`.

### Task 12: Processing pipeline workflow

**Files:**
- Create: `packages/core/src/pipeline.ts` (`runPipeline(deps, versionId, step: StepRunner)`), `packages/cf/src/workflow/process-video.ts` (`ProcessVideoWorkflow extends WorkflowEntrypoint`, adapts `StepRunner` to `step.do`/`step.sleep`), `packages/core/src/indexing.ts`
- Test: `packages/core/src/pipeline.test.ts` (in-memory `StepRunner` + fakes)

**Steps (names are stable for idempotency):** `mark-processing` → `media-start` → loop `media-poll-{n}` with 20 s sleeps until `done`/`failed` (restart job once on `unknown`; max 90 min) → `load-media` → `transcribe-{chunk}` → `analyze` → `detect` → `index` (chunks: transcript windows of ~60 s, one chunk per frame's OCR text, summary; write `search_chunks` + FTS + `SearchIndex.upsert`) → `ready` (version `needs_review`, notify admins) ; on any failure after retries: version `failed` with error, notify admins.

- [ ] Step 1: Tests: happy path ends `needs_review` with analysis, detections and chunks stored; rerunning the pipeline for the same version doesn't duplicate chunks or detections; media `failed` → version `failed`; media `unknown` once → restarted then completes; video with no audio → no transcribe steps, still `needs_review`; replacing a published video creates version 2 while video stays `published` on version 1.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat: durable video processing pipeline`.

## Phase C — Library API

### Task 13: Admin video, review and settings API

**Files:**
- Create: `apps/api/src/routes/admin-videos.ts`, `admin-review.ts`, `admin-taxonomy.ts`, `admin-users.ts`, `admin-settings.ts`, `packages/core/src/publish.ts`, `packages/core/src/audit.ts`
- Test: `apps/api/test/admin.test.ts`, `apps/api/test/admin-guard.test.ts`, `packages/core/src/publish.test.ts`

**Rules (`publish.ts`):** `canPublish(version, detections, decision)`: requires version `needs_review`|`ready`; every detection `confirmed` or `dismissed`; `decision.section === 'customers'` requires ≥ 1 confirmed customer; `decision.section === 'anonymised'` requires zero confirmed customers AND explicit `noCustomerConfirmed: true` (Review Focus #2). Confirming a detection links/creates the customer (optionally adds alias). Dismiss accepts `ignoreForever` → adds to `ignored_orgs`. Reclassifying a published video from `anonymised` to `customers` flags live shares containing it and notifies their creators + admins.

**Routes:** videos list/get/patch/publish/archive/delete/versions; `GET /api/admin/videos/:id/review` → `{version, analysis, detections (with signed frame URLs), suggestions}`; `POST /api/admin/detections/:id/resolve`; taxonomy CRUD `/api/admin/taxonomy/:kind`; customers CRUD + aliases; ignored-orgs CRUD; users list + `PATCH role` (cannot demote the last admin); allowed-domains CRUD; settings get/put (retention months, AI provider read-only banner flag); `GET /api/admin/audit?cursor`.

- [ ] Step 1: `admin-guard.test.ts`: enumerate every registered `/api/admin/*` route from the Hono router and assert member → 403 and anonymous → 401 (no route may be missed).
- [ ] Step 2: `publish.test.ts`: the rules above incl. pending detection blocks publish; anonymised without `noCustomerConfirmed` → conflict.
- [ ] Step 3: `admin.test.ts`: dismiss with `ignoreForever` prevents the same org on the next pipeline run; demoting last admin → 409; deleting a video removes it from shares (item shows unavailable) and deletes R2 prefix; every mutation writes an `audit_log` row.
- [ ] Step 4: FAIL → 5: implement → 6: PASS. Step 7: Commit `feat(api): admin videos, review, taxonomy, users, settings`.

### Task 14: Library read API, search and playback

**Files:**
- Create: `apps/api/src/routes/library.ts`, `apps/api/src/routes/playback.ts`, `packages/core/src/playback-grant.ts`, `packages/core/src/hls-rewrite.ts`, `packages/core/src/search.ts` (RRF merge), `packages/cf/src/search/vectorize.ts`
- Test: `apps/api/test/library.test.ts`, `packages/core/src/playback-grant.test.ts`, `packages/core/src/hls-rewrite.test.ts`, `packages/core/src/search.test.ts`

**Interfaces (Produces):**
- `SearchIndex.upsert(chunks: {id; videoId; vector}[]); query(vector, topK): Promise<{id; score}[]>; deleteByVideo(videoId)`
- `signGrant({sub: 'user:{id}'|'viewer:{id}', videoId, versionId, shareId?, exp}) → string`; `verifyGrant(token) → claims|null`
- `rewriteManifest(text, makeUrl: (relPath) => string): string` (rewrites every URI line and `URI="…"` attribute)
- Routes: `GET /api/library?section&serviceLine&offer&useCase&language&owner&customer&cursor`, `GET /api/library/customers` (customers with ≥ 1 published video + counts), `GET /api/videos/:id` (published only for members), `GET /api/search?q` (hybrid: FTS + vector, RRF k=60, grouped by video with best snippet + `ms`), `POST /api/videos/:id/playback-grant` → `{grant, exp, base}`; `GET /api/play/:grant/master.m3u8`, `/api/play/:grant/:rendition/index.m3u8`, `/api/play/:grant/:rendition/:segment` (Range support, `Cache-Control: private, max-age=60`).

- [ ] Step 1: Tests: member `GET /api/videos/:unpublished` → 404 (not 403, no existence leak); grant tampered/expired → 403; grant for video A can't fetch video B's segment path; manifest rewrite turns `720p/index.m3u8` into `/api/play/{grant}/720p/index.m3u8`; segment path traversal `..%2F` → 400; search for "invoice" ranks the fixture video first and returns its chapter `ms`; search excludes unpublished/archived.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(api): library, hybrid search, signed hls playback`.

## Phase D — Screenings

### Task 15: Screenings API (staff side)

**Files:**
- Create: `apps/api/src/routes/shares.ts`, `packages/core/src/shares.ts`, `packages/core/src/analytics.ts`
- Test: `apps/api/test/shares.test.ts`, `packages/core/src/shares.test.ts`

**Routes:** `POST /api/shares {videoIds[1..20], recipients[0..50], message?, title?, expiry: {kind:'days', days: 7|15|30} | {kind:'date', at} | {kind:'never'}, watermark: boolean, acknowledgeNamedCustomers?: boolean}` → `201 {id, url}` and invite emails to recipients; if any video names customers and no ack → `409 {error:{code:'conflict', details:{namedCustomers:[…]}}}`. `GET /api/shares?scope=mine|all` (all = admin), `GET /api/shares/:id` → `{share, items, viewers:[{email, origin, opens, plays, watchedMs, completion by video, firstSeen, lastSeen}], totals, timeline}`, `PATCH /api/shares/:id {expiry}`, `POST /api/shares/:id/revoke`. Member can only read/revoke own (404 otherwise); admin any. Notifications: `GET /api/notifications`, `POST /api/notifications/:id/read`.

- [ ] Step 1: Tests: named ack flow (409 then 201 with ack, `named_ack_at` set, audit row); only published videos shareable; member reading another member's share → 404; `expiry days:30` sets `expires_at = now + 30d` exactly; share at `expires_at` is expired (boundary, Review Focus #5); revoke is idempotent; URL contains token not stored in DB (only hash).
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(api): screenings create, list, analytics, revoke`.

### Task 16: Viewer public API and tracking

**Files:**
- Create: `apps/api/src/routes/public-share.ts`, `packages/core/src/viewer.ts`, `packages/core/src/tracking.ts`
- Test: `apps/api/test/public-share.test.ts`

**Routes (all under `/api/public/s/:token`):** `GET /` → `{state:'active'|'ended', sender:{name}, title, message, itemCount, expiresAt}` (unknown/revoked/expired tokens → `{state:'ended'}` with identical shape and status 200); `POST /otp/request {email}` → 202 always; `POST /otp/verify {email, code}` → viewer cookie; on first verification: create `viewer` with `origin = invited` if email ∈ recipients else `forwarded` (+ notification + email to creator); `GET /reel` (viewer session for this share required) → items (unavailable items flagged); `POST /videos/:videoId/playback-grant` (video must be in share); `POST /events {videoId, type: 'open'|'play'|'progress'|'complete', positionMs, watchedDeltaMs ≤ 15000}` → upserts `view_stats`, appends `view_events`.

- [ ] Step 1: Tests: viewer session of share A cannot GET reel of share B; revoked share → ended + reel 410 + grant 410 + already-issued grant stops working at next grant refresh (≤ 5 min, documented); `"  Jane@Client.COM "` and `jane@client.com` = same viewer, not a forward (Review Focus #4); unknown email → forwarded + creator notified once; `watchedDeltaMs` 60000 → clamped to 15000; event for video not in share → 404; 6th OTP request in window → 429; response JSON for unknown vs revoked token identical.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(api): viewer verification, reel, tracking, forwards`.

### Task 17: Retention, audit coverage and privacy tools

**Files:**
- Create: `packages/core/src/retention.ts`, `apps/api/src/routes/admin-privacy.ts`, `apps/api/src/scheduled.ts`
- Test: `apps/api/test/privacy.test.ts`, `packages/core/src/retention.test.ts`

**Interfaces:** `runRetention(deps, now)` purges per Global Constraints and settings; `GET /api/admin/privacy/export?email` → JSON of all rows for that email (viewers, events, stats, recipients, otp, audit mentions); `POST /api/admin/privacy/erase {email}` deletes/anonymises those rows, keeps aggregate counts with `email = 'erased'`, writes an audit row without the email.

- [ ] Step 1: Tests: OTP 25 h old deleted, 23 h kept; view events older than retention deleted while `view_stats` totals kept; erase removes email everywhere (grep all tables) and share totals stay equal; export is admin-only.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat: retention job and gdpr privacy tools`.

## Phase E — Frontend

All UI follows spec §9 and Global Constraints. Copy in Mantu voice: short, direct, active. Every screen has loading (skeleton), empty and error states, keyboard access and visible focus.

### Task 18: Web foundation, design system and sign-in

**Files:**
- Create: `apps/web/{index.html,vite.config.ts,src/main.tsx,src/router.tsx,src/styles/{tokens.css,globals.css},src/lib/{api.ts,query.ts,format.ts},src/components/ui/*,src/components/shell/{AppShell,Sidebar,Topbar,NotificationsBell,ThemeToggle}.tsx,src/routes/sign-in.tsx}`, `apps/web/public/fonts/SpaceGrotesk-{Regular,Medium,Bold}.woff2`, `apps/web/public/brand/{logo-dark.png,logo-white.png,logo-email.png,wave.png}` (from the Mantu PPTX skill assets), `e2e/sign-in.spec.ts`, `playwright.config.ts`
- UI primitives: Button (primary/secondary/ghost/danger), Input, OtpInput (6 boxes, paste support), Select, Dialog, Sheet, DropdownMenu, Toast, Badge, Tabs, Skeleton, EmptyState, Capsule (brand motif), Avatar.

**Interfaces (Produces):** `api<T>(path, {method, body})` adds `X-Vision-Request: 1`, parses `AppError`; `useMe()`; route guards `<RequireUser>`, `<RequireAdmin>` (admin nav hidden for members; direct visit → 404 page).

- [ ] Step 1: Write `e2e/sign-in.spec.ts`: enter allowed email → code screen; read code from `/api/dev/outbox`; enter → lands on library; member does not see "Admin" in nav; visiting `/admin` as member shows not-found page; axe finds no serious violations on sign-in.
- [ ] Step 2: Run `npm run e2e -- sign-in` → FAIL. Step 3: implement. Step 4: PASS in light and dark. Step 5: Commit `feat(web): design system, shell, sign-in`.

### Task 19: Vision player

**Files:**
- Create: `apps/web/src/components/player/{VisionPlayer.tsx,grant-loader.ts,Watermark.tsx,Controls.tsx,Chapters.tsx}`
- Test: `apps/web/src/components/player/grant-loader.test.ts`, `e2e/player.spec.ts`

**Interfaces (Produces):** `<VisionPlayer source={{getGrant: () => Promise<{grant, exp, base}>}} chapters? watermarkText? onEvent={(e: {type, positionMs, watchedDeltaMs}) => void} />`. Uses hls.js when `Hls.isSupported()` (incl. ManagedMediaSource) with a custom loader that swaps the grant path segment and refreshes 60 s before `exp`; otherwise native HLS with long grant (Review Focus #3). Custom controls (play, scrub with chapter ticks, quality, speed, fullscreen, captions off), no download menu (`controlsList="nodownload"`, context menu suppressed on the video), moving watermark (position changes every 20 s, 12% opacity), heartbeat every 10 s while playing.

- [ ] Step 1: Unit: loader replaces `/api/play/{old}/` with current grant; refresh scheduled at `exp − 60 s`. E2E: plays fixture for 7 s with grant TTL forced to 5 s via test env and keeps playing; `onEvent` emits `play` then `progress`; WebKit project passes.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): branded hls player with grant refresh and watermark`.

### Task 20: Library experience

**Files:**
- Create: `apps/web/src/routes/{home,customers,customer,anonymised,search,video}.tsx`, `src/components/library/{VideoCard,VideoGrid,FilterBar,CustomerTile,TranscriptPanel,MetaList}.tsx`
- Test: `e2e/library.spec.ts`

**Screens:** Home: dark gradient hero with the featured video (latest published) + rails "Latest", "Data & AI", "Customers", "Anonymised". Customers: tiles grouped by customer (logo initials capsule, video count) → customer page. Anonymised: grid. Filters (service line, offer, use case, language, owner, customer) synced to URL. Search: results grouped by video with highlighted snippet and "jump to 02:14". Video page: player, title, summary, chapters, searchable transcript (click → seek), metadata, "Share" button (opens builder prefilled), "Add to reel".

- [ ] Step 1: E2E: seeded published videos appear in correct sections; filter by language FR narrows grid and persists in URL; search "invoice" → result → click timestamp → player seeks to that ms; unpublished never visible.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): library, customers, anonymised, search, video page`.

### Task 21: Screenings UI

**Files:**
- Create: `apps/web/src/routes/{screenings,screening-new,screening-detail}.tsx`, `src/components/share/{ReelTray,RecipientInput,ExpiryPicker,NamedCustomerAlert,CopyLink,ShareStats,ViewerTable,Timeline}.tsx`
- Test: `e2e/share.spec.ts`

**Behaviour:** Reel tray persists across pages (session storage). Builder: reorder videos, recipients chips (validate emails), message, expiry picker (7/15/30/custom/never), watermark toggle; if 409 named → `NamedCustomerAlert` listing customers with checkbox "I'm allowed to show this to these recipients" → resubmit with ack. Success: link + copy button + "Email sent to N recipients" (or "Email is off — copy the link" when mailer disabled). Detail: KPIs (opens, plays, watch time, completion, forwards), viewer table (invited vs forwarded badge), per-video completion bars, timeline, revoke/extend.

- [ ] Step 1: E2E: share named video → alert → ack → link; share appears in My screenings; after viewer flow (Task 22) detail shows 1 open, 1 play, forward badge for second email; revoke → status Revoked.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): screening builder and analytics`.

### Task 22: Viewer screening room

**Files:**
- Create: `apps/web/src/routes/viewer/{ScreeningLanding,VerifyEmail,ScreeningRoom,ScreeningEnded}.tsx`, `src/components/viewer/{Playlist,SenderCard,PrivacyNotice}.tsx`
- Test: `e2e/viewer.spec.ts`

**Behaviour:** Dark cinematic page, Mantu logo, "{Sender} shared {n} videos with you", message, expiry; email → OTP → room: player + playlist, chapters, sender card (name, email), privacy notice (spec §11 text) and footer link to full notice; auto-advance to next video; ended page for revoked/expired/unknown. No staff navigation, no links into the staff app.

- [ ] Step 1: E2E: invited viewer verifies and watches; forwarded email verifies and is recorded as forwarded; expired screening shows ended page; network calls from `/s/*` never include `Referer`; right-click on video shows no "Save video".
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): viewer screening room`.

### Task 23: Admin portal — upload, review, video management

**Files:**
- Create: `apps/web/src/routes/admin/{dashboard,upload,review-queue,review,videos,video-edit}.tsx`, `src/components/admin/{Uploader,UploadQueue,ProcessingStatus,EvidenceCard,SuggestionField,DetectionList,PublishPanel,VersionHistory,SourceFiles}.tsx`, `src/lib/multipart.ts`
- Test: `apps/web/src/lib/multipart.test.ts`, `e2e/admin.spec.ts`

**Behaviour:** Drag-and-drop final cuts and source files; 3 parallel parts; progress per file; resume after reload via `GET /uploads/:id` (Review Focus #1). Processing status live (poll 5 s). Review: left player, right panels — AI summary/chapters editable, suggestion chips (accept/replace), detections list with frame thumbnail + timestamp (click seeks) and Confirm customer / Dismiss (+ "never flag again"), Publish panel enforcing rules with clear reasons. Video edit: metadata, replace video, versions, source files (upload/download/delete), archive, delete (typed confirmation).

- [ ] Step 1: Unit: `multipart.ts` uploads only missing parts after simulated failure at part 3. E2E (fake media/AI): upload fixture → needs review → detection "ACME Logistics" shown with frame → confirm as new customer → publish to Customers → visible to member under ACME Logistics.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): admin upload, review and video management`.

### Task 24: Admin portal — settings, users, screenings, audit, privacy

**Files:**
- Create: `apps/web/src/routes/admin/{settings,users,all-screenings,analytics,audit,privacy}.tsx`
- Test: `e2e/admin-settings.spec.ts`

**Behaviour:** Settings tabs: Service lines (create/rename/reorder/deactivate; seeded Data & AI), Offers, Use cases, Customers (aliases), Not-a-customer list, Sign-in domains, Retention, AI provider banner ("Demo AI — use non-confidential videos only"). Users: list, promote/demote. All screenings with filters and revoke. Analytics: totals, top videos by views and shares, recent forwards. Audit: filterable log. Privacy: export / erase by email with typed confirmation.

- [ ] Step 1: E2E: add service line "Cloud" → appears in library filter; promote member → sees Admin; erase viewer email → screening detail shows "erased" viewer.
- [ ] Step 2: FAIL → 3: implement → 4: PASS. Step 5: Commit `feat(web): admin settings, users, analytics, audit, privacy`.

## Phase F — Quality, security, delivery

### Task 25: End-to-end suite and accessibility gate

**Files:** `e2e/global-setup.ts` (migrate local D1, seed taxonomy + users + fixture video via fake media), `e2e/full-journey.spec.ts`, `e2e/a11y.spec.ts`
- [ ] Step 1: Full journey: admin uploads → reviews → publishes; member builds 2-video screening; viewer + forwarded viewer watch; member sees analytics; admin revokes; viewer sees ended.
- [ ] Step 2: axe on every route (staff, admin, viewer) in light and dark: zero serious/critical.
- [ ] Step 3: Run `npm run e2e` → PASS on Chromium and WebKit. Step 4: Commit `test: end-to-end journey and accessibility gate`.

### Task 26: Security testing and hardening

**Files:** `docs/security/pentest-report.md`, `docs/security/asvs-checklist.md`, `.semgrep.yml`, `scripts/security/{zap-baseline.sh,attack-tests.ts}`
- [ ] Step 1: `npm audit --omit=dev` and `pip-audit` → no high/critical (fix or document).
- [ ] Step 2: Semgrep (`p/typescript`, `p/react`, `p/secrets`, `p/owasp-top-ten`) → zero unresolved findings.
- [ ] Step 3: `attack-tests.ts` against local `wrangler dev`: token enumeration (1,000 random tokens → all `ended`, no timing outlier > 3σ), OTP brute force lockout, replay after revoke/expiry, cross-share reel/grant/segment access, member → every admin route, IDOR on shares/videos/sources, upload of HTML/SVG disguised as video, oversized parts, CSRF without header / foreign Origin, XSS payloads in titles/messages/emails rendered in UI and emails, path traversal in segment/internal storage, internal storage token scope.
- [ ] Step 4: OWASP ZAP baseline scan against local app → no medium+ alerts unresolved.
- [ ] Step 5: Walk ASVS L2 checklist (V2 auth, V3 session, V4 access control, V5 validation, V7 errors/logging, V8 data protection, V9 comms, V12 files, V13 API, V14 config); record pass/fix/accepted-risk with evidence.
- [ ] Step 6: Fix findings with regression tests; write `pentest-report.md` (scope, method, findings with severity, fixes, residual risks incl. screen recording and edge processing). Commit `security: pentest, fixes and report`.

### Task 27: Documentation

**Files:** `docs/architecture.md` (diagram + ports/adapters), `docs/deploy-cloudflare.md`, `docs/custom-domain-and-email.md`, `docs/entra-id.md` (OIDC adapter design, IT registration steps, redirect URIs, claims mapping), `docs/deploy-azure.md` (service mapping, D1 → Postgres migration steps, adapter list), `docs/gdpr/{privacy-notice.md,lia.md,processors.md,retention.md,dsar-procedure.md}`, `docs/runbook.md` (admin sign-in link, incident steps, rotating secrets), `README.md`
- [ ] Step 1: Each doc reviewed against the code (commands copy-paste runnable). Commit `docs: architecture, deployment, entra, azure, gdpr, runbook`.

### Task 28: Provision, deploy and verify on Cloudflare

**Files:** `scripts/provision.sh` (idempotent: D1 `--jurisdiction eu`, R2 `--jurisdiction eu` + CORS, Vectorize index 1024/cosine + metadata index `videoId`, secrets via `wrangler secret put` prompts), `scripts/seed.ts` (taxonomy Data & AI, allowed domains, not-a-customer seed list, bootstrap admin), `scripts/import-videos.ts` (uploads the approved files from `~/Downloads` through the real upload API using an admin session)
- [ ] Step 1: Prereqs (Tony): `npx wrangler login`; Docker Desktop running.
- [ ] Step 2: `scripts/provision.sh` → resources listed by `wrangler d1 list`, `wrangler r2 bucket list`, `wrangler vectorize list`.
- [ ] Step 3: `npm run deploy` (builds web, deploys Worker + container image); apply remote migrations; seed.
- [ ] Step 4: Verify on `https://vision.<account>.workers.dev`: security headers present; admin sign-in via `admin-signin-link`; import Tony's approved videos; each reaches `needs_review` with transcript, OCR text, summary and detections; publish; search finds them; playback works on desktop Chrome and iPhone Safari; create a screening (email disabled → copy link).
- [ ] Step 5: Record evidence (screenshots, command output) in `docs/deploy-cloudflare.md#verification`. Commit `chore: provision and deploy to cloudflare`.

---

## Appendix — table columns

- `users(id, email UNIQUE, name, role, created_at, last_login_at, disabled_at)`
- `allowed_domains(domain PK, created_at, created_by)`
- `sessions(id_hash PK, user_id, created_at, last_seen_at, expires_at, ip_prefix, user_agent)`
- `otp_challenges(id, purpose, email, share_id, code_hash, attempts, expires_at, consumed_at, created_at)`
- `rate_limits(key PK, window_start, count)`
- `taxonomy_terms(id, kind, name, slug, position, active, created_at; UNIQUE(kind, slug))`
- `customers(id, name, aliases JSON, created_at, created_by)`; `ignored_orgs(id, name, normalized UNIQUE, reason, created_at, created_by)`
- `videos(id, title, description, status, section, service_line_id, offer_id, language, owner_user_id, current_version_id, published_version_id, created_at, updated_at, published_at, archived_at, created_by)`
- `video_customers(video_id, customer_id PK pair)`; `video_use_cases(video_id, term_id PK pair)`
- `video_versions(id, video_id, number, status, source_key, source_size, source_name, duration_ms, width, height, hls_prefix, poster_key, workflow_id, error, created_at, created_by)`
- `video_analysis(version_id PK, transcript JSON, ocr JSON, summary, chapters JSON, suggestions JSON, language_detected, models JSON, created_at)`
- `detections(id, version_id, video_id, text, normalized, matched_customer_id, source, start_ms, frame_key, confidence, status, resolved_by, resolved_at, resolution_note)`
- `source_files(id, video_id, key, name, size, content_type, created_at, created_by)`
- `uploads(id, kind, key, r2_upload_id, video_id, filename, size, content_type, part_size, parts JSON, created_by, created_at, completed_at)`
- `shares(id, token_hash UNIQUE, created_by, title, message, expires_at, revoked_at, watermark, named_ack_at, flagged_at, created_at)`
- `share_items(share_id, video_id, position)`; `share_recipients(share_id, email, invited_at)`
- `viewers(id, share_id, email, domain, origin, first_verified_at, last_seen_at; UNIQUE(share_id, email))`
- `viewer_sessions(id_hash PK, viewer_id, share_id, expires_at, created_at)`
- `view_events(id, share_id, viewer_id, video_id, type, position_ms, watched_ms, created_at)`
- `view_stats(share_id, viewer_id, video_id, opens, plays, watched_ms, max_position_ms, completed, last_at; PK triple)`
- `notifications(id, user_id, kind, payload JSON, created_at, read_at)`
- `audit_log(id, actor_type, actor_id, action, target_type, target_id, metadata JSON, ip_prefix, created_at)`
- `settings(key PK, value JSON)`; `search_chunks(id, video_id, version_id, kind, start_ms, end_ms, text)`; `dev_outbox(id, to_email, subject, html, text, created_at)`
