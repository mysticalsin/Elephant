# Tasks: Problem room, calculator stub, and champion brief

**Input**: Design documents from `/specs/001-buyer-experience/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/problem-room.md, quickstart.md

**Tests**: Tests are required. A failing test task precedes each implementation task. Tests are never optional. Tony authorized implementation on `cursor/vision-speckit-pilot`, not merged, in card t892s3372. Do not start any implementation task until Sentinel has reviewed plan.md "Security & data". That review is NOT RUN. This phase does not implement. See plan.md.

**Backlog**: VISION-BUYER-EXPERIENCE-PLAN

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to
- A test task is never optional. It is written to fail before the implementation task it constrains

## Phase 1: Setup

**Purpose**: Confirm the slice adds no dependency and no new schedule.

- [ ] T001 Record in the implementation PR that `package.json`, the lockfile, and `apps/api/wrangler.jsonc` are unchanged, per plan.md. This is a check, not a behaviour change. No new package, cron, or binding is added.

---

## Phase 2: Foundational (blocks all stories)

**Purpose**: The state machine, the assembly rules, and the additive tables. The migration does not touch `share_questions`.

**Independent of a story**: no buyer-facing behaviour until a story phase lands.

### Tests (required; must fail before the matching implementation)

- [ ] T002 [P] Write a failing test in `packages/core/src/problem-room-state.test.ts` for FR-010's status rules: `edit` stays `draft`, `release` moves `draft` to `released`, a second `release` is refused, a buyer event cannot release, an unknown stored status loads as `draft`.
- [ ] T004 [P] Write a failing test in `packages/core/src/problem-room.test.ts` for FR-001, FR-002 and FR-012: no template means unavailable; an illustrative, unreviewed, revoked, expired, stale, internal-only or channel-excluded proof is refused; a cleared proof is allowed; a later block means the proof is not evidence.
- [ ] T006 [P] Write a failing test in `packages/db/src/problem-room.test.ts` that `0006_problem_room.sql` creates the template, binding, assumption, calculator-open and brief tables, each with a first-stored time, and that applying it does not insert, delete, or alter `share_questions`.

### Implementation (only after the named test is red)

- [ ] T003 Implement the pure transition in `packages/core/src/problem-room-state.ts` after T002 has failed. One writer of `released`, as data-model.md describes. (depends on T002)
- [ ] T005 Implement assembly rules in `packages/core/src/problem-room.ts` after T004 has failed. Call the existing `rightsVerdict`. Do not add a second rights decision. (depends on T004)
- [ ] T007 Add `packages/db/migrations/0006_problem_room.sql` and the matching `packages/db/src/schema.ts` tables after T006 has failed. Do not rewrite `0001` through `0005`. Do not add a column to `share_questions`. (depends on T006)
- [ ] T008 Write a failing repository test in `packages/db/src/repos/problem-room.test.ts` that a replaced in-range assumption keeps one row per buyer (FR-004, FR-005), that the first-stored time does not move, and that a missing row is not stored as zero. This test is listed after T007 because it needs the tables. (depends on T007)
- [ ] T009 Implement `packages/db/src/repos/problem-room.ts` after T008 has failed. (depends on T007, T008)

**Checkpoint**: Core rules and tables exist. No route is public yet. The purge is not in yet.

---

## Phase 3: User Story 4 - One 90-day full purge (Priority: P1)

**Goal**: One function inside the existing daily job deletes buyer questions, calculator entries, calculator-open marks, and champion-brief text 90 days after each row was first stored. Erasure does the same immediately for one person. Logs and audit hold no content.

**Independent Test**: spec.md User Story 4, scenarios 1 through 7. Call `runRetention` directly. Do not add a cron.

### Tests for User Story 4 (required; write them to fail first)

- [ ] T026 [P] [US4] Write a failing test in `packages/core/src/retention.test.ts` for FR-009, FR-016 and SC-007: one function runs three concerns in order (questions, calculator records, brief text); a row first stored 90 × 24 hours and one millisecond ago is due; a row one millisecond younger is not; replacing a value or editing brief text does not move the clock; the oldest due rows are taken first and a row past the run's budget stays due for the next run; the function is invoked from `runRetention` and is not a second scheduler.
- [ ] T027 [P] [US4] Write a failing test in `apps/api/test/privacy.test.ts` for FR-014, FR-017, FR-018 and FR-019: the purge deletes the question row (body and answer), the assumption row (value and unit), the open mark, and the brief row (body text); no R2 key remains; a younger row of each kind remains; erasure before day 90 deletes that person's rows immediately; a later purge does not recreate them; erasure after the purge does not recreate them; the purge log and the erasure audit entry contain counts and concern names only, and contain no question body, answer, assumption value, or brief text. Asking, answering, and confirming are not what deletes the row. (depends on T007)

### Implementation for User Story 4

- [ ] T028 [US4] Implement `purgeBuyerRoomRecords` in `packages/core/src/retention.ts` and the store queries in `packages/db/src/retention-store.ts` after T026 and T027 have failed. Call it once from `runRetention`. Three concerns, one drain, at most 10 statements shared across them, oldest due rows first, so the daily run stays at or under 899 D1 statements. Extend `erase` in `packages/db/src/repos/privacy.ts` so the same person's calculator entries, open marks, and brief rows are deleted in that existing erasure batch. Do not edit `apps/api/wrangler.jsonc`, `apps/api/src/worker.ts`, or `apps/api/src/scheduled.ts`. (depends on T007, T026, T027)
- [ ] T029 [US4] Extend `packages/core/src/retention.test.ts` with a failing test that `docs/gdpr/retention.md` states the 90-day full delete for buyer questions, calculator entries, and champion-brief text (FR-020). Same file as T026, so it is not parallel with T026. It fails until that page says so.
- [ ] T030 [US4] Update `docs/gdpr/retention.md` and the pointer in `docs/gdpr/privacy-notice.md` after T029 has failed and T028 has passed. Cite the code. Do not copy the constitution into those pages. (depends on T028, T029)

**Checkpoint**: The purge and the erasure path meet FR-009 and FR-016 through FR-020. Saves are not exposed yet.

---

## Phase 4: User Story 1 - Approved problem and cleared proof (Priority: P1)

**Goal**: A buyer sees a problem room only when one synthetic template is approved and one cleared synthetic proof is bound. There is no counsel step.

**Independent Test**: No template shows an unavailable room. A synthetic cleared proof shows the problem and the recorded caveats. A non-synthetic record is refused.

### Tests for User Story 1 (required; write them to fail first)

- [ ] T010 [P] [US1] Write a failing test in `apps/api/test/problem-room.test.ts` for FR-001, FR-002, FR-003, FR-012 and FR-015: unavailable without a template; bind refused for a proof that is not cleared; a cleared synthetic proof returns the problem and the caveats; a non-synthetic record is refused and no counsel state is required; approve and bind write an audit entry that does not contain a buyer value.
- [ ] T012 [P] [US1] Write a failing test in `apps/web/src/components/viewer/problem-room.test.tsx` for SC-004 and FR-003: unavailable copy is the existing unavailable room, and an available room shows the problem and the caveats with no extra tagline.

### Implementation for User Story 1

- [ ] T011 [US1] Extend `apps/api/src/routes/shares.ts` and `apps/api/src/routes/public-share.ts` with the staff approve/bind actions and the buyer read, after T010 has failed. (depends on T003, T005, T009, T010)
- [ ] T013 [US1] Show the problem and the proof in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T012 has failed. No new tagline. (depends on T011, T012)

**Checkpoint**: User Story 1 is testable with synthetic data. The calculator does not save yet.

---

## Phase 5: User Story 2 - Assumptions stay unknown until the buyer saves them (Priority: P2)

**Goal**: An in-range save is remembered for that buyer. Everything else stays unknown. No result is computed. The screening metric matches SC-003. The row is eligible for the purge from Phase 3.

**Independent Test**: The calculator scenarios in spec.md User Story 2, plus the metric's empty and error states.

### Tests for User Story 2 (required; write them to fail first)

- [ ] T014 [P] [US2] Extend `apps/api/test/problem-room.test.ts` with a failing test for FR-004, FR-005, FR-006, FR-007, FR-008, FR-009 and SC-006: an in-range save is stored and a replace does not move the first-stored time; an out-of-range save leaves the stored value unchanged; the other buyer receives no value; a refused-analytics buyer can save and no watch event is written; these actions do not insert or delete `share_questions` (FR-014).
- [ ] T016 [P] [US2] Extend `apps/web/src/components/viewer/problem-room.test.tsx` with a failing test for FR-006 and SC-002: an unsaved assumption renders as unknown, and no result and no return figure are rendered.
- [ ] T018 [P] [US2] Write a failing test in `apps/web/src/routes/screening-detail.test.tsx` for FR-013 and SC-003: error shows no number; a window with no opens shows "no rooms in this window" and no rate; a window with opens and no saves shows 0 and the denominator; 30-day and 90-day figures are separate; the as-of time is shown. The figure is not asserted on `apps/web/src/routes/admin/analytics.tsx`.

### Implementation for User Story 2

- [ ] T015 [US2] Implement assumption save and replace, and the calculator-open mark, in `apps/api/src/routes/public-share.ts` and `packages/db/src/repos/problem-room.ts` after T014 has failed. The first-stored time is set once. (depends on T011, T014, T028)
- [ ] T017 [US2] Implement the assumption form in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T016 has failed. (depends on T015, T016)
- [ ] T019 [US2] Implement the metric on `apps/web/src/routes/screening-detail.tsx` and the staff read in `apps/api/src/routes/shares.ts` after T018 has failed. Do not add it to the watch-analytics page. Rows the purge has deleted are not counted. (depends on T015, T018)

**Checkpoint**: User Stories 1, 2 and 4 work for the calculator. The brief is not released yet.

---

## Phase 6: User Story 3 - Champion brief without a send (Priority: P3)

**Goal**: The buyer edits a draft. Staff release that buyer's brief. Nothing is sent. The body is deleted with the row by the purge from Phase 3.

**Independent Test**: Another viewer cannot see the draft. Release leaves the dev outbox unchanged. A second release is refused.

### Tests for User Story 3 (required; write them to fail first)

- [ ] T020 [P] [US3] Extend `apps/api/test/problem-room.test.ts` with a failing test for FR-007, FR-010, FR-011, FR-012 and SC-005: the buyer edits a draft and an edit does not move the first-stored time; the other viewer does not receive it; staff release once and the dev outbox count stays the same; a second release is refused; the buyer cannot release; a later rights block means the brief is not returned as evidence; the audit entry for release contains no brief text.
- [ ] T022 [P] [US3] Extend `apps/web/src/components/viewer/problem-room.test.tsx` with a failing test for FR-011: the owner sees the draft, and a payload for a different buyer does not render it.

### Implementation for User Story 3

- [ ] T021 [US3] Implement draft edit and staff release in `apps/api/src/routes/public-share.ts` and `apps/api/src/routes/shares.ts` after T020 has failed. Release calls the pure transition from T003. It does not call a mailer. (depends on T015, T020, T028)
- [ ] T023 [US3] Implement the draft and released brief in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T022 has failed. (depends on T021, T022)

**Checkpoint**: All four stories are independently testable with synthetic data.

---

## Phase 7: Cross-cutting

- [ ] T024 [P] Add the brief machine to the inventory in `docs/state-machines.md` as a new row that references `packages/core/src/problem-room-state.ts`. Do not copy `STATE-MACHINE-STANDARD.md` or the existing inventory into the spec. Do this in the implementation change, not in the spec-only commit. (depends on T003)
- [ ] T025 Run the journey in `specs/001-buyer-experience/quickstart.md`, including the existing `e2e/rooms.spec.ts` question path and the purge steps, and record each step as pass or NOT RUN. (depends on T013, T017, T019, T023, T028, T030)

---

## Dependencies & Execution Order

### Phase Dependencies

- Setup has no code dependency.
- Foundational blocks every story.
- User Story 4 depends on the tables from T007 and on the existing `share_questions` rows. It does not depend on the room UI.
- User Story 1 has no dependency on User Story 2 or 3. It does not have to wait for the purge, because a template is not buyer content.
- User Story 2 depends on the buyer read from User Story 1 and on the purge from T028, so a save is not shipped without the delete.
- User Story 3 depends on the buyer row from User Story 2 and on T028, so the brief body has a purge before it is stored.
- T025 depends on the stories it exercises.

### Within Each User Story

- A failing test MUST precede each implementation task. Tests are never optional.
- T003 after T002. T005 after T004. T007 after T006. T008 after T007. T009 after T008.
- T026 and T027 are the failing purge tests. T029 extends the same file as T026, after that test is sketched. T028 after T026 and T027. T030 after T028 and T029.
- T011 after T010. T013 after T012. T015 after T014 and T028. T017 after T016. T019 after T018. T021 after T020 and T028. T023 after T022.

### Parallel Opportunities

- T002, T004 and T006 touch different files and may run together.
- T026 may run before the tables exist, because it uses a stand-in store. T027 may run after T007. T026 and T027 may run together once T007 is done.
- T010 and T012 may run together. T014, T016 and T018 may run together. T020 and T022 may run together.

## Implementation Strategy

The retention floor is User Story 4: one purge inside the job that already runs. The room MVP is User Story 1. User Story 2 adds the calculator only after that purge exists. User Story 3 adds the brief. Do not deploy. An admin deploys, and only after Sentinel has reviewed Security & data. The branch is not merged.

## Notes

- No new cron, no new binding, and no new infrastructure. T001 and T028 both say so.
- The typo from the first draft is ignored. No task asserts it or assigns it a meaning.
- Tony authorized the build (card t892s3372). Sentinel has not reviewed the plan. Do not start T003 or any later implementation task in this phase.
