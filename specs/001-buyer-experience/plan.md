# Implementation Plan: Problem room, calculator stub, and champion brief

**Branch**: `cursor/vision-speckit-pilot` (git). Spec directory `specs/001-buyer-experience` (`.specify/feature.json` points here).

**Date**: 2026-11-12

**Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-buyer-experience/spec.md`

## Summary

Add one synthetic problem template, one synthetic cleared proof, a buyer-editable assumption form, and a champion-brief draft that staff can release without sending anything. Unknown stays unknown. No computed result. Watch analytics stay behind Allow.

Buyer questions, calculator entries, calculator-open marks, and champion-brief text are kept 90 days from first store, then deleted fully by one function inside the daily retention job that already runs. Tony authorized implementation on this isolated branch (card t892s3372). This plan is the spec update. It writes no product code. Sentinel reviews Security & data before any build.

## Technical Context

**Language/Version**: TypeScript on Node 22, the version in `.nvmrc`.

**Primary Dependencies**: None added. The web app, the Worker, and the database packages already in the repo are enough. A new dependency would need a written reason, and this slice has none.

**Storage**: D1 for the new rows. R2 is unchanged. These records have no R2 object. The purge still deletes an object if a row ever stored a key. In this slice that count is zero.

**Testing**: Vitest for the state machine, the assembly rules, the retention purge, and the repository. Playwright for the buyer path. Tests are written to fail before the behaviour exists.

**Target Platform**: The existing Cloudflare Worker and the existing web app. No new service.

**Project Type**: Web application, the layout already in `apps/web`, `apps/api`, `packages/core`, and `packages/db`.

**Performance Goals**: Saving one assumption or loading the room is one request. No batch job is added for the page. The purge is one extra drain inside the daily job, bounded so the run stays under D1's statement cap.

**Constraints**: No outreach and no real send. Synthetic rooms only. No counsel step. No new cron, no new binding, no new infrastructure. No product-code change in this phase. No remote migration. No deploy. The branch is not merged.

**Scale/Scope**: One template and one proof per screening link. One saved value per buyer per assumption. One brief per buyer. Questions stay in the table they already use.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Gate | Result |
| --- | --- | --- |
| I. Simple first | One template, one proof, a form, a draft. No calculator engine. | Pass |
| II. No bolt-ons | No new dependency and no new service. The written reason is in Complexity Tracking. | Pass |
| III. Delete before adding | No parallel rights gate. The proof uses the verdict already in `packages/core/src/rooms.ts`. The purge extends `runRetention` rather than adding a second scheduler. | Pass |
| IV. Explicit state | Brief status is `draft` or `released`. An unknown stored value loads as `draft`. One writer releases. | Pass |
| V. Red first | tasks.md puts a failing test before every behaviour change, including the purge. | Pass |
| VI. Security and data | The section below names auth, data, consent, retention, the schedule, migrations, audit, providers, and Sentinel. | Pass as a written gate. Sentinel review is NOT RUN. |
| VII. Evidence over claims | SC-003 has unit, denominator, ranges, freshness, grain, empty, and error. | Pass |
| VIII. Owner decisions are verbatim | Card t892s3372 and the standing question sentence are quoted in spec.md Clarifications and marked RESOLVED. | Pass |
| IX. One source per rule | This plan cites `AGENTS.md` would be cited if it existed. It does not on this tree. Consent and retention cite `docs/gdpr/`. Deploy cites `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`. The constitution is not copied. | Pass |
| Vision: consent and tracking | No watch event on save, edit, or release. Analytics still wait for Allow. | Pass |
| Vision: questions kept 90 days, then purged | This slice adds that purge for questions, calculator records, and brief text, inside the existing daily job. | Pass |
| Vision: admin-only deploy | This phase does not deploy. A later deploy is an admin action. | Pass |
| Vision: every change starts with a spec | This directory is that spec. | Pass |

No violation. No Complexity Tracking entry is required for a new mechanism. The purge is one function in the module that already owns retention.

## Project Structure

### Documentation (this feature)

```text
specs/001-buyer-experience/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── problem-room.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
apps/web/src/routes/screening-detail.tsx    staff metric on the screening
apps/web/src/routes/watch.tsx               buyer room
apps/api/src/routes/public-share.ts         buyer routes on the link
apps/api/src/routes/shares.ts               staff routes
apps/api/src/worker.ts                      existing scheduled handler, unchanged
apps/api/src/scheduled.ts                   existing daily entry, unchanged
apps/api/wrangler.jsonc                     existing cron, unchanged
packages/core/src/rooms.ts                  rights verdict, reused
packages/core/src/problem-room.ts           assembly and unknown rules
packages/core/src/problem-room-state.ts     brief status
packages/core/src/retention.ts              one purge function, three concerns
packages/db/src/repos/                       rows, including the retention store
packages/db/src/retention-store.ts          queries the purge calls
packages/db/migrations/0006_problem_room.sql
packages/core/src/*.test.ts
apps/api/test/
e2e/rooms.spec.ts
```

**Structure Decision**: The repo is already a web application. This slice adds modules beside the screening-room code. It does not add an app or a package. The purge is a function in `packages/core/src/retention.ts`, called from `runRetention`. The store methods live in `packages/db/src/retention-store.ts`, which already implements `RetentionStore`.

## Security & data

### Auth

A buyer is known only after the screening link has verified them, which `apps/api/src/routes/public-share.ts` already does. Staff routes stay on the staff session in `apps/api/src/routes/shares.ts`. A forwarded link does not identify the opener. One buyer does not read another buyer's values or brief.

### Data

Stored: the synthetic template (problem statement, assumption name, unit, range, approved or draft), the synthetic proof binding (which existing story), the buyer's saved assumption values, calculator-open marks, and the buyer's brief text and status. Existing buyer questions stay in `share_questions`.

Shown: the problem, the proof, the caveats already on that proof, the buyer's own values, and unknown for the rest. No computed result and no return figure.

Not stored and not shown: any number the buyer did not enter, any real template, any real proof asset, and any watch progress from this slice.

### Privacy and consent

Watch analytics still wait for Allow, as `docs/gdpr/consent-copy.md` describes. This slice does not copy that document and does not add a watch event on save, edit, or release.

A buyer who refuses or has not chosen can still watch and ask questions. Saving an assumption is the feature the buyer used, not covert tracking.

The privacy notes that must be updated when the code lands are `docs/gdpr/retention.md` and `docs/gdpr/privacy-notice.md`, which points at it. They state the 90-day full delete. This phase does not edit those files.

### Retention

Tony, card t892s3372: "Keep buyer calculator entries and champion-brief text 90 days, then delete them fully". Standing answer: "Keep buyer questions for 90 days". Both are 90-day retention, then a scheduled purge.

**Schedule mechanism.** The production Worker already runs one cron, `0 3 * * *`, set in `apps/api/wrangler.jsonc` under `env.production.triggers.crons`. The `scheduled` handler in `apps/api/src/worker.ts` calls `runScheduled` in `apps/api/src/scheduled.ts`, which calls `runRetention` in `packages/core/src/retention.ts`. Dev and e2e configs keep `"crons": []` and are exercised by calling `runRetention` directly, as the privacy tests already do. The buyer-content purge is one function called from `runRetention`. It is not a new cron trigger, not a new binding, and not new infrastructure. No change to `wrangler.jsonc`.

**Owner decision, recorded so it is not added.** A different clock, a second cron, a queue, or a new binding is not required for this purge. None of those is added. If a later change needed a new cron trigger in wrangler config, a new binding, or other new infrastructure, that would be a separate owner decision and would be written here before anyone added it.

**One function, three concerns.** `runRetention` calls one function, `purgeBuyerRoomRecords`. Inside it, three concerns run in a fixed order: buyer questions, calculator records (assumption entries, then open marks), champion-brief text. The concerns are separate steps in that function. They are not three new jobs in the job list and not three deletes scattered through the routes.

**Statement budget.** `packages/core/src/retention.ts` documents the current run as 11 drains of at most 80 statements, plus one settings read, plus at most 8 statements for abandoned uploads: 889, under D1's 900-statement cap. This purge is one additional drain with a budget of 10 statements shared across its three concerns (batches of 500, same batch size as the other drains). 889 + 10 = 899. Oldest due rows go first. A remainder waits for the next 03:00 UTC run, which is the pattern the other drains already use. No due row is skipped in favour of a newer one. The comment in `retention.ts` is updated to the new count when the function is added. The cap is not raised by adding a cron.

**Clock.** 90 × 24 hours from the row's first-stored time, the same day length as `READ_NOTIFICATION_RETENTION_MS` divided by 90. The admin setting `retentionMonths` is not this clock. That setting is 1 to 60 months for view events and the audit log, and a month there is 30.44 days. Replacing a value or editing brief text does not move the first-stored time.

**Delete fully.**

- Question concern: delete the `share_questions` row. That removes the identifier, link, viewer, story, body, status, answer, who answered, and the times. The meeting brief is computed from these rows in `packages/core/src/rooms.ts`. It is not stored. After the rows are gone, a later brief is empty.
- Calculator concern: delete the assumption-entry row (identifier, link, buyer, assumption, value, unit, times) and the open-mark row (link, buyer, opened time). No derived numeric result is stored.
- Brief concern: delete the champion-brief row, including the body. The body is the derived brief text. Status and release metadata go with the row. There is no second stored rendering.
- Object storage: none of these rows has an R2 key. The purge deletes an object when a row carries a key, then deletes the row. This slice stores no key, so the object count is zero. The test asserts no key remains.
- Caches: the API does not put question bodies, assumption values, or brief text in a shared cache. Responses that carry them stay uncached (`no-store` or private, matching the share routes). After the row is gone, the next read returns nothing. The purge does not write a cache entry.

**Erasure.** `erase` in `packages/db/src/repos/privacy.ts` already deletes that person's `share_questions` immediately. The same erasure batch also deletes that person's assumption entries, open marks, and brief rows, without waiting for day 90. If erasure already removed the rows, the daily purge deletes nothing for them and does not recreate them. If the purge already removed them, erasure completes and does not recreate them. Erasure still anonymises the viewer row as it does today. The purge does not anonymise viewers. It only deletes these rows.

### Migration

Every D1 migration this slice touches:

| Migration | Action |
| --- | --- |
| `packages/db/migrations/0001_init.sql` | Unchanged. |
| `packages/db/migrations/0002_fts.sql` | Unchanged. |
| `packages/db/migrations/0003_seed_defaults.sql` | Unchanged. |
| `packages/db/migrations/0004_share_link.sql` | Unchanged. |
| `packages/db/migrations/0005_screening_rooms.sql` | Unchanged. `share_questions` already has `created_at`, which is the question clock. No question-table change. |
| `packages/db/migrations/0006_problem_room.sql` | The only new migration. Additive. Creates the problem-template, proof-binding, assumption-entry, calculator-open, and champion-brief tables, each with a first-stored time that later writes do not move. No backfill. No seed of a real template or a real proof. |

No remote migration is applied in this phase. No migration is applied to production. An admin applies `0006` later, under `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`.

### Audit

Approving a template, binding or unbinding a proof, and releasing a brief write an audit entry with the staff actor, the screening, the action, and the time. The entry does not copy the buyer's assumption values or the brief text.

The daily purge logs counts and concern names only (`retention.done`), the same rule `docs/gdpr/retention.md` already states for the other drains. An erasure audit entry records that the erasure happened and how many viewer rows matched. It does not hold a question body, an answer, an assumption value, a unit, or brief text. The existing erasure path already rewrites audit metadata so it does not keep the person's address. This slice does not put the new content into that metadata.

### Provider changes

None. No mailbox, no CRM, no MCP, no model call, no new media provider. Release is a status change on the link. It does not send.

### Sentinel review

NOT RUN. Tony authorized implementation on the isolated branch `cursor/vision-speckit-pilot`, not merged (card t892s3372). Sentinel reviews this section before any implementation task is started. This phase does not start those tasks.

## Rollback

This phase has no deploy and writes no product data. Rollback of the spec branch is to leave it unmerged. `main` stays `df6f62c4d2f4022021466712bd62c6822b45ab43` until Tony merges something else.

A later implementation is additive. Reverting the code returns buyers to today's screening room. New tables are unused by the old code. Dropping them, if a deploy had applied `0006`, is a later migration that drops only those new tables. It must not drop `share_questions`, `viewer_consents`, or `video_rights`. That migration is written with the implementation, not here, and an admin deploys it. See `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`. This plan does not deploy.

Rows the purge or an erasure has already deleted stay deleted. Rollback does not restore them. That is what "delete fully" means.

## Test plan

Tests are written to fail before the implementation they constrain. tasks.md lists them. The suite that must exist before the slice is called done:

- Pure tests for the brief state machine, the rights reuse, the unknown rules, the first-stored clock, and the cutoff at 90 × 24 hours.
- Repository tests that a buyer cannot read another buyer's row, that a non-synthetic template or proof is refused, and that the migration does not rewrite `share_questions`.
- Retention tests, against the one function, that a question, an entry, an open mark, and a brief older than 90 days are deleted fully, that a younger row remains, that an edit does not move the clock, that erasure and the purge do not recreate rows, that no R2 key remains, and that the log and the audit entry contain no content.
- Route tests that a save writes no watch event, and that release writes no outbox row.
- One Playwright path: unavailable room, then synthetic template and cleared proof, then a save, then unknown for the rest, then a release with no send.

`npm test` is not run in this phase. No product code changes.

## Complexity Tracking

No constitution violation.

| Addition | Why it is not a bolt-on |
| --- | --- |
| No new dependency | The form, the draft, the metric, and the purge use the packages already in the repo. |
| No new schedule | The purge is one function inside `runRetention`, on the cron the Worker already has. |
