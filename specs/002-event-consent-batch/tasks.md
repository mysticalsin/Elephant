# Tasks: Consent gate inside the watch-event batch

**Input**: `specs/002-event-consent-batch/spec.md`

**Tests**: The failing test is written before the batch predicate. It must fail while the consent read stays outside `db.batch`.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: User Story 1

- [x] T001 [US1] Write a failing test in `packages/db/test/repos.test.ts`: after an allowed play is stored, `recordEvent` runs on a database that commits a withdrawal inside `batch`, before the statements. Expect no new `view_events` row, no `view_stats` increase, and no `last_seen_at` move. The allowed play remains.
- [x] T002 [US1] Make the event insert `INSERT ... SELECT ... WHERE latestAnalyticsSql = 1`, and apply that same predicate to the stat upsert and the last-seen update inside the same batch. Depends on T001 failing first.

## Phase 2: Amendment R-7-3 and R-7-2

- [x] T003 [US2] Write a failing test in `apps/api/test/rooms.test.ts`: after 30 allow posts, a deny still answers 200 and is stored. An allow in that same hour stays 429.
- [x] T004 [US2] Do not count or refuse `analytics: false` in `POST /consent`. Keep the allow limit, the policy-version lock, and the identical-choice dedupe. Depends on T003 failing first.
- [ ] T005 [US3] Write a failing test that `viewStatUpsert` and `upsertViewStat` each require the predicate argument.
- [ ] T006 [US3] Make the predicate required on both functions. `recordEvent` keeps passing the current-allow predicate. Depends on T005 failing first.
