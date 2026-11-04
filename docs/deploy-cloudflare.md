# Deploy to Cloudflare

How to take Vision from a clean checkout to a running deployment on your own Cloudflare account. Every command runs from the repository root unless a `cd` says otherwise.

Status: written before the first real deployment. Commands were checked against `wrangler` 4.156 (`--help`) and the repo, not against a live account. The first deployment fills in [Verification](#verification-filled-during-first-deployment).

## Prerequisites

- A Cloudflare account on the **Workers Paid** plan (Containers, Workflows and Vectorize need it).
- Node 22 and npm. Run `npm install` once at the repo root.
- **Docker running locally.** `wrangler deploy` builds `services/media/Dockerfile` and pushes the image. Build for `linux/amd64` (Docker Desktop on Apple silicon: the Dockerfile header shows the flag).
- `openssl` for generating secrets.
- Logged in: `cd apps/api && npx wrangler login`, then `npx wrangler whoami` to confirm the account.

Pick the names now and keep them. The repo expects these, set in `apps/api/wrangler.jsonc`:

| Resource | Name | Binding |
|---|---|---|
| Worker | `vision` | n/a |
| D1 database | `vision` | `DB` |
| R2 bucket | `vision-media` (`eu` jurisdiction) | `BUCKET` |
| Vectorize index | `vision-chunks` | `VECTORS` |
| Workflow | `vision-process-video` | `PROCESS_VIDEO` |
| Container class and Durable Object | `VisionMedia` | `MEDIA` |
| Workers AI | n/a | `AI` |

## One-time provisioning

Run from `apps/api` so wrangler finds `wrangler.jsonc`:

```bash
cd apps/api
```

### 1. D1, EU jurisdiction

```bash
npx wrangler d1 create vision --jurisdiction eu
```

The output includes a `database_id`. Paste it over the placeholder `00000000-0000-0000-0000-000000000000` in the **top-level** `d1_databases` block of `apps/api/wrangler.jsonc`. Leave the `env.dev` and `env.e2e` ids alone: they are local simulations.

A jurisdiction is fixed at creation. You cannot add it later.

### 2. R2, EU bucket

```bash
npx wrangler r2 bucket create vision-media --jurisdiction eu
```

The binding in `wrangler.jsonc` already says `"jurisdiction": "eu"`.

No CORS rules are needed. Browsers never talk to R2: uploads go through the Worker in 50 MiB parts, and playback streams through the Worker too. If you later add direct browser access, set rules with `npx wrangler r2 bucket cors set vision-media --jurisdiction eu --file cors.json`.

### 3. Vectorize, 1024 dimensions, cosine

```bash
npx wrangler vectorize create vision-chunks --dimensions 1024 --metric cosine
npx wrangler vectorize create-metadata-index vision-chunks --propertyName videoId --type string
```

1024 matches `bge-m3`. Create the metadata index **before** the first video is processed: Vectorize only indexes metadata on vectors written after the index exists. Today's queries do not filter on `videoId`, so this is future-proofing, not a requirement.

### 4. Secrets

Vision refuses to start unless all seven are set, each at least 32 characters (`apps/api/src/config.ts`).

| Secret | Purpose |
|---|---|
| `OTP_PEPPER` | Keys the HMAC of every stored sign-in code. |
| `SESSION_PEPPER` | Keys the HMAC of staff and viewer session ids. |
| `PLAYBACK_SECRET` | Signs playback grants. |
| `MEDIA_SECRET` | Worker to container authentication. Also passed to the container. |
| `MEDIA_TOKEN_SECRET` | Signs storage tokens for the container. Worker only. |
| `SHARE_LINK_KEY` | Seals share tokens at rest so creators can copy a link again. |
| `BOOTSTRAP_ADMIN_EMAIL` | First admin. Not random: your work address. |

Generate and store each one. Wrangler cannot show a secret again, so keep a copy of at least `SHARE_LINK_KEY` in the Mantu password manager. Losing it makes every stored screening link unrecoverable.

```bash
for name in OTP_PEPPER SESSION_PEPPER PLAYBACK_SECRET MEDIA_SECRET MEDIA_TOKEN_SECRET SHARE_LINK_KEY; do
  openssl rand -base64 48 | npx wrangler secret put "$name"
done
echo "you@mantu.com" | npx wrangler secret put BOOTSTRAP_ADMIN_EMAIL
```

Replace `you@mantu.com` with your address. Use different values for every secret. To see what is set: `npx wrangler secret list`.

If wrangler says the Worker `vision` does not exist yet, it offers to create it: accept. If your wrangler version refuses, do step 5 first and set the secrets afterwards. Until all seven exist, every request answers 500.

Optional variable, not a secret: `PRIVACY_CONTACT_EMAIL` (shown on the viewer privacy page, default `privacy@mantu.com`). Add it to `vars` in `wrangler.jsonc` to change it.

### 5. Origin

`APP_ORIGIN` ships as `https://vision.invalid`. It must be the real public origin: it goes into emailed links, and the media container calls back to it for storage, so processing fails while it is wrong.

You learn the `workers.dev` address on the first deploy. Deploy, read the URL in the output (`https://vision.<your-subdomain>.workers.dev`), put it in `vars.APP_ORIGIN`, deploy again. With a custom domain, see [custom-domain-and-email.md](custom-domain-and-email.md).

## Migrations

Remote database, from `apps/api`:

```bash
npx wrangler d1 migrations list vision --remote
npx wrangler d1 migrations apply vision --remote
```

Wrangler lists the unapplied files, asks you to confirm, and captures a backup first. The files live in `packages/db/migrations` (`0001_init`, `0002_fts`, `0003_seed_defaults`, `0004_share_link`). `0003` seeds the allowed sign-in domains (`mantu.com`, `amaris.com`) and the `Data & AI` service line.

Run migrations **before** deploying code that needs them.

## Deploy

```bash
cd ../..                                  # repo root
npm ci
npm run build -w @vision/web              # the Worker serves apps/web/dist
cd apps/api
npx wrangler deploy
```

Do not use `npm run deploy`: it is a stub that exits with an error. The first deploy builds and pushes the media image, which takes a while. Later deploys reuse unchanged layers.

Then do step 5 above (origin) if you have not.

## First admin sign-in

Email is probably not available yet (no domain, so `MAILER=disabled`). Mint a single-use link instead. From the repo root:

```bash
npm run admin:signin-link -w @vision/api -- you@mantu.com --origin https://vision.<your-subdomain>.workers.dev
```

Who the link works for:

- **`BOOTSTRAP_ADMIN_EMAIL`, no account yet:** the link creates the admin account and signs it in. This is the first-deployment case.
- **An existing user:** the user must be an active admin. A member or a disabled account is sent to `/sign-in?link=expired`.
- **Any other address with no account:** refused the same way. The link never creates anyone but the bootstrap admin.

Minting a link needs Cloudflare account access: the script writes a hashed token into the remote `vision` database with `wrangler d1 execute`, so you must be logged in (`npx wrangler login`) with write access to that database. Then it prints a URL. Open it within 15 minutes. It works once.

Flags: `--env production|dev|e2e` (default `production`), `--origin <url>` (required for production), `--dry-run` (prints the SQL and URL, runs nothing).

## Smoke checks

Replace `$ORIGIN` with your origin.

```bash
ORIGIN=https://vision.<your-subdomain>.workers.dev

# SPA is served, with the security headers
curl -sI "$ORIGIN/" | grep -i -E "^HTTP|content-security-policy|strict-transport"

# Not signed in: 401 JSON
curl -s -o /dev/null -w "%{http_code}\n" "$ORIGIN/api/me"            # expect 401

# CSRF gate: a state-changing call without the header is refused
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$ORIGIN/api/auth/signout"   # expect 403

# Same call done properly is accepted
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$ORIGIN/api/auth/signout" \
  -H "Origin: $ORIGIN" -H "X-Vision-Request: 1"                       # expect 200

# A dead share link looks like every other dead link
curl -s "$ORIGIN/api/public/s/not-a-real-token"                       # expect {"state":"ended"}
```

Then in the browser, signed in as admin:

1. Upload a short, non-confidential clip at `/admin/upload`. Watch the status reach `needs_review`.
2. Review, publish, find it in the library, play it.
3. Create a screening to yourself. Without email you copy the link from the screening page; open it in a private window. The code step needs email, so full viewer verification waits for the domain.
4. Check `/admin/audit` shows the actions.

Tail logs while you test:

```bash
npx wrangler tail vision --format pretty
```

## Updating

Same sequence: migrations (if any), build the SPA, `npx wrangler deploy`. Secrets persist across deploys.

## Rollback

Code only:

```bash
npx wrangler deployments list
npx wrangler rollback <version-id> --message "reason"
```

Rollback does not touch D1. A migration that already ran stays. Write forward-only, backwards-compatible migrations, or restore the database as well.

Database, within the last 30 days:

```bash
# the timestamp is an example: use the moment just before the damage (UTC)
npx wrangler d1 time-travel info vision --timestamp 2026-11-04T09:00:00Z
npx wrangler d1 time-travel restore vision --timestamp 2026-11-04T09:00:00Z
```

Restoring replaces the whole database with its state at that moment. Everything after it is lost, including sign-ins and tracking events. Take the bookmark from `info` first, so you can undo the restore. See [runbook.md](runbook.md#backups).

R2 has no point-in-time restore. Deleting a video deletes its R2 prefix for good.

## Cost notes

Directional. Check the Cloudflare pricing pages before you commit; numbers change.

- Fixed: the Workers Paid plan, $5 a month.
- Usage: Workers requests and CPU (every asset request runs the Worker), D1 rows read and written, R2 storage and operations (no egress fee), Vectorize stored and queried dimensions, Workers AI usage, Workflows steps, Container run time while a job is processing.
- The design target at demo scale is under about $20 a month on top of the plan.
- The big levers: video volume (R2 storage, transcode time), how many videos you re-process, and the Workers AI model used for analysis.
- A domain costs about $10 a year at Cloudflare Registrar.
- Containers: `max_instances` is 3 and the instance type is `standard-3` (`wrangler.jsonc`). An instance sleeps 15 minutes after its last request, so idle cost is low.

## Verification (filled during first deployment)

Task 28 completes this section with real results. Leave the placeholders until then.

- [ ] Account, region and plan confirmed.
- [ ] D1, R2, Vectorize created; ids recorded.
- [ ] Workers AI model ids re-verified (`packages/cf/src/ai/models.ts` lists the ones to check: `whisper-large-v3-turbo`, `bge-m3`, `kimi-k2.6`; the analysis request shape for images and `json_schema` is unconfirmed).
- [ ] Media image built and the container started.
- [ ] End-to-end upload to publish on a real clip.
- [ ] Vector relevance floor calibrated with real `bge-m3` scores.
- [ ] Container region and jurisdiction confirmed (see [gdpr/processors.md](gdpr/processors.md)).
- [ ] Smoke checks above all pass.


## First deployment record

The live record of the first deployment (resource ids, what was verified, Cloudflare Access setup) is in [deployment-record.md](deployment-record.md).
