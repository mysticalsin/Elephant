# Implementation Plan: Problem room, calculator stub, and champion brief

**Branch**: `cursor/vision-speckit-pilot` (git) | **Date**: 2026-11-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-buyer-experience/spec.md`

**Note**: Planning only. No application code is changed by this plan. The Spec Kit path helper reports the feature directory name when `SPECIFY_FEATURE` is unset; the git branch is `cursor/vision-speckit-pilot`.

## Summary

Add one approved problem template, one cleared proof, a buyer-owned assumption calculator, and a per-buyer champion brief on an existing screening link. Unknown assumptions stay unknown. Nothing is sent. Watch analytics stay behind Allow.

Private questions, the meeting brief, rights, domain lock, consent and copy-link are already on main `df6f62c4d2f4022021466712bd62c6822b45ab43`. This plan does not rebuild them.

Execution of the tasks is gated. Tony has not, in the words available to this pilot, authorized implementation of the slice. See Clarifications in the spec. The tasks exist so a later writer can start red-first after that authorization, and after Sentinel has reviewed this security section.

## Technical Context

**Language/Version**: TypeScript on Node 22, the toolchain `CONTRIBUTING.md` already requires.

**Primary Dependencies**: None added. Reason: the screening link, rights decision, consent receipt and staff roles already exist. A new framework would be a bolt-on.

**Storage**: The existing application database, by an additive migration after `0005_screening_rooms`. No new database.

**Testing**: The existing test runner (`npm test`) and, for the browser journey, the existing Playwright suite. Tests are required and are written to fail first. They were not run for this pilot: NOT RUN.

**Target Platform**: The existing Cloudflare Workers application and web app. This plan does not deploy.

**Project Type**: Web application already split into `apps/web`, `apps/api`, `packages/core` and `packages/db`.

**Performance Goals**: No new throughput target. One save is one buyer's assumption on one link. A number is not invented here.

**Constraints**: No send, no mailbox, no CRM, no MCP, no new dependency, no covert tracking, no invented result, no non-synthetic content until the owner names it. "6 6 6" stays unknown.

**Scale/Scope**: One template and one proof in the mechanism. How many real rooms a pilot may hold is OPEN (owner) and is not guessed.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

This section is required. Re-checked after Phase 1 on 2026-11-12. Result unchanged.

| Rule | Result |
| --- | --- |
| I. Simple first | Pass. One problem, one proof, one calculator, one brief. No new channel and no tagline. |
| II. No bolt-ons | Pass. The metric sits on the screening, not on the watch-analytics page. See research.md. |
| III. Delete before adding | Pass. No new dependency. New modules follow the existing question-thread split. Written reason below. |
| IV. Explicit state | Pass. Brief status is a typed state, typed events, one pure transition, one writer. Inventory reference: `docs/state-machines.md`. That file is not edited by this spec-only change. |
| V. Red first | Pass. tasks.md places a failing test before each implementation task. Tests are not optional. |
| VI. Security and data are a floor | Pass. The section below is filled. Sentinel review: NOT RUN. |
| VII. Evidence over claims | Pass. No product test was run in this pilot. Those runs are NOT RUN. |
| VIII. Owner decisions are verbatim | Pass. Five questions are OPEN (owner) in spec.md. No answer was invented. No Jarvis message id exists for them. |
| IX. One source per rule | Pass. `CONTRIBUTING.md`, `docs/gdpr/` and `docs/state-machines.md` are referenced, not copied. `AGENTS.md` and `CLAUDE.md` are absent at this main. |
| Vision: tracking only after Allow | Pass. This slice adds no watch event. A refusal still watches, asks and, once retention is recorded, saves. |
| Vision: buyer questions kept 90 days then purged | Not claimed met. On this main, question rows are not purged at 90 days. This plan does not add question rows, does not extend their life, and does not weaken the rule. Closing the gap is a separate spec. It is not this slice, because it would change the store that already shipped. |
| Vision: admin-only deploy | Pass. This pilot does not deploy. A later deploy stays with an admin, per `CONTRIBUTING.md`. |
| Vision: every change starts with a spec | Pass. This document is that spec. Tony, verbatim: "Spec Kit required for every change". |

**Written reason for the new modules (principle III).** `packages/core/src/question-state.ts` is already the pure transition for the question thread, and `packages/core/src/rooms.ts` holds the room rules. The brief is a second lifecycle. Putting it in `rooms.ts` would give that file two machines. A wrapper with one production caller is rejected. The new pair is `packages/core/src/problem-room-state.ts` (the transition) and `packages/core/src/problem-room.ts` (assembly rules). Each has its test as the other caller, which is the same shape as the question thread. No new package.

**Complexity Tracking**: no constitution violation to justify. The pre-existing question-purge gap is recorded above and is not relaxed.

## Security & data

### Auth

Staff actions (approve a template, bind a proof, release a brief, read the metric) use the staff session the screening already requires. A member who does not have that screening is refused, the same way another member is already refused the question queue.

Buyer actions (open the room, save an assumption, edit a draft) require the verified viewer session for that link. An unverified visitor gets the unavailable treatment the link already uses. One buyer's rows are not readable by another viewer of the same link.

### Data

Stored, once a retention rule exists: the template (problem statement, assumption name, unit, range, approved or draft), the proof binding (which existing story), the buyer's saved assumption values, and the buyer's brief text and status.

Shown: the problem, the proof, the caveats already on that proof, the buyer's own values, and unknown for the rest. No computed result and no return figure.

Not stored and not shown: any number the buyer did not enter, any client the owner has not named, any meaning for "6 6 6", and any watch progress from this slice.

### Privacy and consent

Watch analytics still wait for Allow, as `docs/gdpr/consent-copy.md` describes. This slice does not copy that document and does not add a watch event on save, edit or release.

A buyer who refuses or has not chosen can still watch and ask questions. Saving an assumption is the feature the buyer used, not covert tracking. It is still refused until a retention rule is recorded (FR-009), so a refusal of analytics is not turned into a silent store.

### Retention

Buyer questions: the constitution says they are kept 90 days, then purged. This slice does not implement that purge and does not change question rows. The gap on main remains. It needs its own spec.

Calculator entries and brief text: how long they are kept, and whether a purge removes the text, the row, or both, is OPEN (owner). Until that answer is in spec.md Clarifications with a message id, the save and the brief edit store nothing.

No period is invented here.

### Migration

Additive. Existing screenings, questions, consents and rights rows stay. No backfill. A screening has no problem room until staff approve a template and bind a proof.

The next migration after `packages/db/migrations/0005_screening_rooms.sql` is the one this slice adds. It does not rewrite `0005`.

### Audit

Approving a template, binding or unbinding a proof, and releasing a brief write an audit entry with the staff actor, the screening, the action and the time. The entry does not copy the buyer's assumption values or the brief text. Those can be personal data and do not belong in a log line.

A refused save because no retention rule exists writes no row and no value. A count of refusals is enough if a log is needed, with no body.

### Provider changes

None. No mailbox, no CRM, no MCP, no model call, no new media provider. Release is a status change on the link. It does not send.

### Sentinel review

NOT RUN. Sentinel reviews this section before any implementation task is started. This pilot does not claim that review.

## Rollback

This pilot has no deploy and writes no product data. Rollback of the spec branch is to leave it unmerged. `main` stays `df6f62c4d2f4022021466712bd62c6822b45ab43` until Tony merges something else.

A later implementation is additive. Reverting the code returns buyers to today's screening room. New tables are unused by the old code. Dropping them, if a deploy had applied the migration, is a later migration that drops only those new tables. It must not drop `share_questions`, `viewer_consents` or `video_rights`. That migration is written with the implementation, not here, and an admin deploys it. See `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`. This plan does not deploy.

Records written by a future save are removed by that same later migration, or left in place if the owner would rather keep them until the retention answer. That choice is part of the OPEN retention question. It is not decided here.

## Test plan

Tests are required. Each implementation task in tasks.md is preceded by the test that fails before that code exists. Nothing below was run in this pilot. Status: NOT RUN.

| Behaviour | Failing test first | Proof command, when a writer runs it |
| --- | --- | --- |
| Brief state machine | `packages/core/src/problem-room-state.test.ts` | `npm test` for that file |
| Assembly rules, including a refused illustrative proof | `packages/core/src/problem-room.test.ts` | `npm test` for that file |
| Additive migration, questions untouched | `packages/db` test named in tasks.md | `npm test` in `packages/db` |
| Save refused with no retention rule; in-range save; out-of-range refusal; other viewer sees nothing | `apps/api/test/problem-room.test.ts` | `npm test` for that file |
| No watch event on save when analytics were refused | same API test | `npm test` for that file |
| Buyer room and staff metric empty/error states | `apps/web/src/components/viewer/problem-room.test.tsx` and the screening-detail test | `npm test` for those files |
| Release sends nothing | API test asserts the dev outbox is unchanged | `npm test` for that file |
| Existing question journey still passes | existing `apps/api/test/rooms.test.ts` and `e2e/rooms.spec.ts` | `npm test` and `npm run e2e` when the writer changes the room UI |

A test may supply a retention rule inside that test so the in-range save, the empty metric and the error metric can all be proved. That test rule is not a production period and is not an answer to the open retention question. Production still stores nothing until the owner records a rule.

`npm test` is not run in this pilot because no application code is changed.

## Project Structure

### Documentation (this feature)

```text
specs/001-buyer-experience/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/problem-room.md
├── tasks.md
├── analysis.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
packages/core/src/problem-room-state.ts
packages/core/src/problem-room-state.test.ts
packages/core/src/problem-room.ts
packages/core/src/problem-room.test.ts
packages/db/migrations/0006_problem_room.sql
packages/db/src/schema.ts
packages/db/src/repos/problem-room.ts
apps/api/src/routes/shares.ts
apps/api/src/routes/public-share.ts
apps/api/test/problem-room.test.ts
apps/web/src/routes/viewer/ScreeningRoom.tsx
apps/web/src/routes/screening-detail.tsx
apps/web/src/components/viewer/problem-room.test.tsx
```

**Structure Decision**: Stay inside the existing monorepo. Staff routes extend `apps/api/src/routes/shares.ts`, next to the question queue that is already there. Buyer routes extend `apps/api/src/routes/public-share.ts`, next to consent and questions. The buyer UI extends `ScreeningRoom.tsx`. The metric extends `screening-detail.tsx`, not `apps/web/src/routes/admin/analytics.tsx`.

`docs/state-machines.md` gains an inventory row only in the implementation change, not in this spec-only commit. The row references the new transition function and does not copy the standard.

## Complexity Tracking

No violation. The table is empty on purpose.

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| None | — | — |
