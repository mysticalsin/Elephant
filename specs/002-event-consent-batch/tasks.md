# Tasks: Consent gate inside the watch-event batch

**Input**: `specs/002-event-consent-batch/spec.md`

**Tests**: The failing test is written before the batch predicate. It must fail while the consent read stays outside `db.batch`.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: User Story 1

- [ ] T001 [US1] Write a failing test in `packages/db/test/repos.test.ts`: after an allowed play is stored, `recordEvent` runs on a database that commits a withdrawal inside `batch`, before the statements. Expect no new `view_events` row, no `view_stats` increase, and no `last_seen_at` move. The allowed play remains.
- [ ] T002 [US1] Make the event insert `INSERT ... SELECT ... WHERE latestAnalyticsSql = 1`, and apply that same predicate to the stat upsert and the last-seen update inside the same batch. Depends on T001 failing first.
