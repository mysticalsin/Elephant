# Vision

Share a customer story in a private room, keep the knowledge behind a bid beside it, and see who watched only after they allow it.

Vision is a video library with screening rooms, analytics, Knowledge, and admin. Signed-in staff use one web app. A viewer opens one link, confirms their email, and watches. Nothing about how they watched is stored until they choose Allow.

The people and the customer companies in these loops are fictional: Casey Lane, Avery Cole, and Northwind Freight. Mantu, on the wordmark and in the analytics heading, is this app's own name. No token is in these pictures.

## Library

A published story is the front of the library. Open it for the summary, the chapters, and the transcript.

![The library features a Northwind Freight story, then opens the summary and chapters](docs/media/library.gif)

## Screening room

A viewer who has confirmed their email gets the room. Allow and No, thanks carry the same weight. Until they choose, watch analytics are not stored. After Allow, the choice becomes Withdraw. The viewer's address moves over the picture when the sender left the watermark on.

![A viewer allows watch tracking in a Northwind Freight screening room](docs/media/screening-room.gif)

## Knowledge

Knowledge is its own section. Staff who hold it upload a file or paste text, then search. A hit is the passage, with the item it came from.

![A search for eleven minutes returns the Northwind Freight invoice note](docs/media/knowledge.gif)

## Analytics

Analytics counts published videos, screenings, viewers, opens, plays, and watch time for a window of 30, 90, or 365 days. Each figure says whether it is a snapshot at the request, a total inside the window, or a first verification.

![Analytics for the last 30 days. The heading says screenings are used across Mantu, the app's own name, then the videos played most in that window](docs/media/analytics.gif)

## Admin, access, and the bid pipeline

The dashboard counts what is in review, processing, failed, published, and live as a screening. Access lists the roles and the sections each one grants. Bid Pipeline is one of those sections: the seeded Bid manager, Bid contributor, Pricing approver, Reviewer, and Director roles each hold a different slice of it. The Bid Pipeline page is the entry the app ships for someone who holds `bid`.

![The dashboard, the roles that grant Bid Pipeline, and the Bid Pipeline page](docs/media/admin.gif)

## How it works

The browser talks only to the API. The web app is the staff and viewer UI. Domain rules sit behind the API and do not import a platform. The database and object storage are ports those rules call. The media service prepares a video and writes the results back through the API.

```mermaid
flowchart LR
  subgraph clients [Browser]
    Staff[Staff]
    Viewer[Viewer]
  end

  Web["Web app<br/>apps/web"]
  API["API<br/>apps/api"]
  Core["Domain rules<br/>packages/core"]
  DB[("Database<br/>packages/db")]
  Store[("Object storage<br/>storage port")]
  Media["Media service<br/>services/media"]

  Staff --> Web
  Viewer --> Web
  Web --> API
  API --> Core
  Core --> DB
  Core --> Store
  API -->|start one job| Media
  Media -->|read and write that job| API
```

What the code does with a story:

1. A staff member signs in. The web app, `apps/web`, calls the API, `apps/api`. The API is a Hono app (`apps/api/src/app.ts`) and also serves the built web app.
2. An upload is stored through the storage port. The API then starts a prepare job. The media service (`services/media`, `vision_media/app.py`) probes the file, builds a stream, and reads on-screen text. It has no storage credentials of its own: it reads and writes `/internal/storage` with a token scoped to that job (`apps/api/src/routes/internal-storage.ts`).
3. Domain rules in `packages/core` turn the result into a transcript, a summary, chapters, and organisation names. A name has to be confirmed or dismissed before the story can be published. The library and a screening play the published version. An admin can preview another processed version of a video that has not been deleted; that grant is honoured only while the admin account is active (`authorizeManifest` and `authorizeAdminPreview` in `apps/api/src/routes/playback.ts`).
4. A screening is one link, a list of videos, the recipients, and an expiry (`packages/core/src/schemas/share.ts`). The database stores `token_hash`, a hash of the token, and `token_enc`. `token_enc` is the raw token sealed with AES-GCM, `base64url(iv).base64url(ciphertext)` with a fresh 12-byte IV, so the creator can copy the link again (`encryptShareToken` in `packages/core/src/shares.ts`). `token_enc` is null on older rows (`packages/db/src/schema.ts`).
5. The viewer confirms their email with a six-digit code. Playback then uses a signed grant. The default grant lasts 300 seconds (`PLAYBACK_GRANT_TTL_SECONDS`). The player never receives a storage URL.
6. Watch events are accepted only after the viewer has allowed analytics for the current wording (`analyticsAllowed` in `packages/core/src/rooms.ts`). The database row is written by `packages/db`.

Local development does not start the media service. `npm run dev` uses the stand-in that copies a fixed ten-second fixture into storage (`FakeMediaJobs`) and a stand-in that writes a fixed transcript. The featured story in these loops shows the poster stored for that story.

## Security and privacy

This is what the running code enforces.

**Sign-in.** Staff pages render only for a signed-in user (`RequireUser` in `apps/web`). The API rejects a staff call that has no session with "Sign in required". Sign-in is a six-digit code emailed to the address. The address named `BOOTSTRAP_ADMIN_EMAIL` becomes the admin on first sign-in. Any other address must be on an allowed domain. A viewer is not a staff user: they confirm the email for that one screening, and the session works only for that screening.

**Roles.** A role is a set of sections, fixed in `packages/core/src/access/roles.ts`. Admin holds every section. A new staff user who is not the bootstrap admin gets Manager, which is videos and shares. Knowledge, Bid Pipeline, Access, and Platform are separate sections, and a person can hold more than one role. The API checks the section before the handler. `/api/admin/knowledge` requires `knowledge`, `/api/admin/access` requires `access.admin`, and the other `/api/admin` routes require `platform.admin`. Bid Pipeline routes do not exist for someone without `bid` (the response is 404). A path whose section they do not hold is refused (403).

**Tenant and region.** Knowledge rows are stored and read with a tenant id. An upload uses the fixed id `local` (`UPLOAD_TENANT_ID` in `packages/core/src/knowledge/source.ts`). This tree does not partition the rest of the database by tenant. Separately, a person's region scope is computed from location, team, and Power BI signals (`packages/core/src/access/scope.ts`). Admin sees every region. With no signal provider, everyone else sees none. A missing or conflicting signal leaves an empty scope and one review. The Director role does not itself widen the region set.

**Consent before tracking.** Which videos a viewer opened, and how far they watched, is stored only after they press Allow for the current wording. No choice, No thanks, or an older wording stores nothing, and the API still answers the same way. No thanks also deletes watch events already stored for that viewer. Confirming the email, and the fact of the visit, is kept either way. Questions still work without Allow.

A daily job deletes buyer-room rows older than 90 days (`BUYER_RETENTION_MS`). The schedule in the API configuration is 03:00 UTC. The local dev configuration leaves that schedule empty. Knowledge stays until someone who may delete it deletes it.

## Getting started

You need Node 22 and npm. The media service is not required for this loop.

`npm test` includes a root check that launches WebKit. `npm install` does not download that browser, so install it before `npm test`.

```bash
npm install
npx playwright install webkit
cd apps/api
{
  for n in OTP_PEPPER SESSION_PEPPER PLAYBACK_SECRET MEDIA_SECRET MEDIA_TOKEN_SECRET SHARE_LINK_KEY MCP_CREDENTIAL_KEY; do
    echo "$n=$(openssl rand -base64 48)"
  done
  echo "BOOTSTRAP_ADMIN_EMAIL=casey.lane@example.test"
} > .dev.vars.dev
npx wrangler d1 migrations apply DB --local --env dev
cd ../..
npm run dev
```

`npm run dev` builds the web app, then starts the API on <http://localhost:8787>. Wrangler is the local server. Its dev environment keeps the database on this machine and uses the media and AI stand-ins, so this does not need an account. `.dev.vars.dev` is git-ignored. Use your own bootstrap address if you prefer. That address is the one the server will create as admin.

Open <http://localhost:8787>, enter the bootstrap address, and read the six-digit code from <http://localhost:8787/api/dev/outbox?to=casey.lane@example.test>. Use a browser that will store a `Secure` cookie on `http://localhost` (Chrome and Firefox do). The dev outbox exists only in local development.

These commands were run on this branch, from a clean local database, and the server answered on port 8787.

## Tests

From the repository root, after the WebKit install in Getting started:

```bash
npm run typecheck
npm run lint
npm test
```

`npm test` runs the workspace unit and integration tests. The media service has its own suite. From `services/media`, with [uv](https://docs.astral.sh/uv/) and Python 3.12:

```bash
uv run pytest
```

On a clean clone, `npm install`, then `npx playwright install webkit`, then `npm test` exited 0. The root check was 31 passed. The workspace tests were api 923, web 407, cf 143, core 622, and db 111. `uv run pytest` in `services/media` passed 81. The end-to-end browser suite is described in [CONTRIBUTING.md](CONTRIBUTING.md) and was not part of this change.

## Layout

| Path             | What it is                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `apps/web`       | React app: library, screenings, Knowledge, Bid Pipeline, the viewer room, and admin.          |
| `apps/api`       | HTTP API, sessions, and the scheduled purge. Serves the built web app.                        |
| `packages/core`  | Domain rules: pipeline, shares, consent, roles, region scope, retention. No platform imports. |
| `packages/db`    | Schema, repositories, and migrations.                                                         |
| `packages/cf`    | Adapters the API wires in, including storage and the media stand-in.                          |
| `services/media` | Media service: probe, transcode, keyframes, on-screen text.                                   |
| `e2e`            | Playwright tests.                                                                             |
| `specs`          | Feature specs.                                                                                |
| `.specify`       | Constitution, the current feature pointer, and spec templates.                                |
| `docs/media`     | The loops on this page.                                                                       |

## Contributing

Read the [constitution](.specify/memory/constitution.md) before a behaviour change. It is the authority for the specs, and the code is the authority for behaviour that has already shipped.

Every change starts with the spec-kit flow: constitution, specify, clarify, plan, tasks, and analyze. The specify CLI is not a dependency. The current feature directory is the `feature_directory` in [`.specify/feature.json`](.specify/feature.json). The template is [`.specify/templates/spec-template.md`](.specify/templates/spec-template.md). A feature lands under [`specs/`](specs).

Branch and review rules, and the pull request template, are in [CONTRIBUTING.md](CONTRIBUTING.md). Use fictional names in fixtures, examples, and pictures. Do not commit a secret.

Pictures on this page: fictional data only. Do not put a real customer, a real address, or a token in this repository.
