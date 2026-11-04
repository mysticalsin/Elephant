# Vision

Vision is Mantu's private library for finished customer videos: success stories, demos, offer showcases.

Staff find the right video fast. Admins keep the library clean. Anyone on staff can send a Mantu-branded, secure, tracked screening link to a customer in under a minute.

- **Library.** Videos by service line, offer, use case, language, owner and customer. A Customers section and an Anonymised section. Search by meaning and by exact name.
- **Automatic understanding.** Each upload is transcoded to HLS, transcribed, read for on-screen text, summarised and chaptered. Customer names are detected with evidence. Detection fails closed: an admin reviews every hit before a video can be published as anonymised.
- **Screenings.** One or many videos behind one link. Email code for every viewer, no download, expiry, revoke, moving watermark. Opens, plays, watch time, completion and forwards are tracked.
- **Roles.** Admin and Member, enforced on the server.
- **Portable.** Ports and adapters. Runs on Cloudflare today. Azure later, without rewriting the core.

Design spec: [`docs/specs/2026-10-31-vision-design.md`](docs/specs/2026-10-31-vision-design.md).

## Screenshots

Captured by the Playwright suite (`apps/web/screenshots`).

|                                                                                  |                                                                         |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Library home](apps/web/screenshots/task-20/home-light.jpg)                      | [Video page](apps/web/screenshots/task-20/video-desktop.jpg)            |
| [Search results](apps/web/screenshots/task-20/search-results.jpg)                | [Share builder](apps/web/screenshots/task-21/builder.jpg)               |
| [Screening detail and tracking](apps/web/screenshots/task-21/detail-desktop.jpg) | [Viewer landing](apps/web/screenshots/task-22/landing-desktop.jpg)      |
| [Viewer screening room](apps/web/screenshots/task-22/room-desktop.jpg)           | [Viewer privacy notice](apps/web/screenshots/task-22/privacy.jpg)       |
| [Admin dashboard](apps/web/screenshots/task-23/dashboard.jpg)                    | [Review detections](apps/web/screenshots/task-23/review-detections.jpg) |
| [Analytics](apps/web/screenshots/task-24/analytics.jpg)                          | [Audit log](apps/web/screenshots/task-24/audit.jpg)                     |

## Quick start

Prerequisites: Node 22 and npm. No Cloudflare account is needed to run locally: development uses fake AI and media providers and an in-database outbox for email.

```bash
npm install
```

Create the local secrets file (git-ignored) and the local database, then start the app:

```bash
cd apps/api
{ for n in OTP_PEPPER SESSION_PEPPER PLAYBACK_SECRET MEDIA_SECRET MEDIA_TOKEN_SECRET SHARE_LINK_KEY; do echo "$n=$(openssl rand -base64 48)"; done; echo "BOOTSTRAP_ADMIN_EMAIL=you@mantu.com"; } > .dev.vars.dev
npx wrangler d1 migrations apply DB --local --env dev
cd ../..
npm run dev
```

`npm run dev` builds the web app and runs `wrangler dev --env dev` on <http://localhost:8787>. Use your own address instead of `you@mantu.com`.

Sign in: enter that address, then read the code from the dev outbox at <http://localhost:8787/api/dev/outbox?to=you@mantu.com>. The first sign-in with `BOOTSTRAP_ADMIN_EMAIL` creates the admin.

Use Chrome or Firefox for local development. The session cookie is `Secure`, and Safari refuses it from a plain `http` origin. The end-to-end suite runs over https for that reason.

Other commands:

```bash
npm run typecheck   # tsc in every workspace, plus the e2e project
npm run lint        # eslint
npm test            # unit and integration tests in every workspace
npm run build       # production build of the web app
npm run format      # prettier
```

### End-to-end tests

Playwright runs Chromium and WebKit, each against its own local server and database (`scripts/e2e-server.mjs`).

```bash
npx playwright install chromium webkit   # once
npm run e2e
```

The suite also regenerates the screenshots.

### Security tests

```bash
npm run security:attack            # attack tests against a throwaway local server (about 10 minutes)
npm run security:semgrep           # Semgrep registry packs and project rules (needs network)
scripts/security/zap-baseline.sh   # OWASP ZAP baseline scan (needs Docker)
```

Results and the penetration test report are in [docs/security](docs/security/pentest-report.md).

### Media service

The Python service in `services/media` has its own tests. It needs [uv](https://docs.astral.sh/uv/) and Python 3.12:

```bash
cd services/media
uv sync
uv run pytest
```

Building the image needs Docker: `docker build --platform linux/amd64 -t vision-media services/media`.

## Repository layout

| Path             | Package        | What it holds                                                                                                     |
| ---------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| `apps/api`       | `@vision/api`  | Hono API, Worker entry (`src/worker.ts`), Node entry (`src/node.ts`), `wrangler.jsonc`, admin sign-in link script |
| `apps/web`       | `@vision/web`  | React SPA: library, share builder, viewer pages, admin portal; screenshots                                        |
| `packages/core`  | `@vision/core` | Domain logic with no platform imports: pipeline, detection, OTP, sessions, grants, shares, retention, ports       |
| `packages/db`    | `@vision/db`   | Drizzle schema, repositories, D1 migrations                                                                       |
| `packages/cf`    | `@vision/cf`   | Cloudflare adapters: R2, Vectorize, Workers AI, Workflows, Containers, mailers                                    |
| `services/media` |                | Python media container: ffmpeg, keyframes, OCR                                                                    |
| `e2e`            |                | Playwright tests                                                                                                  |
| `scripts`        |                | `e2e-server.mjs`                                                                                                  |
| `docs`           |                | Documentation, below                                                                                              |

## Documentation

| Page                                                                                                                                                                                                    | For                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Architecture](docs/architecture.md)                                                                                                                                                                    | Diagram, ports and adapters, request flows, security model           |
| [Deploy to Cloudflare](docs/deploy-cloudflare.md)                                                                                                                                                       | Provisioning, secrets, migrations, deploy, rollback, cost            |
| [Custom domain and email](docs/custom-domain-and-email.md)                                                                                                                                              | Domain, routing, Cloudflare Email Service, MAILER                    |
| [Microsoft Entra ID](docs/entra-id.md)                                                                                                                                                                  | Sign-in design and what IT registers (not implemented yet)           |
| [Deploy to Azure](docs/deploy-azure.md)                                                                                                                                                                 | Service mapping, D1 to PostgreSQL, adapters, estimate (later phase)  |
| [Runbook](docs/runbook.md)                                                                                                                                                                              | Admin link, secrets rotation, incidents, monitoring, backups, limits |
| GDPR: [privacy notice](docs/gdpr/privacy-notice.md), [LIA](docs/gdpr/lia.md), [processors](docs/gdpr/processors.md), [retention](docs/gdpr/retention.md), [DSAR procedure](docs/gdpr/dsar-procedure.md) | Privacy and data protection                                          |

## Status

The MVP runs end to end locally. The first real deployment, with a custom domain and live email, is next. Until then the deploy guides are checked against the code and `wrangler --help`, not against a live account. Not built yet: Entra ID sign-in, the Azure adapters.

The npm cache lives in `.cache/npm` (see `.npmrc`).
