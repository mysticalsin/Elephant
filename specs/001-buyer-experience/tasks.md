# Tasks: Problem room, calculator stub, and champion brief

**Input**: Design documents from `/specs/001-buyer-experience/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/problem-room.md, quickstart.md

**Tests**: Tests are required. A failing test task precedes each implementation task. Tests are never optional. Do not start any implementation task until Sentinel has reviewed plan.md "Security & data" and Tony has authorized implementation in spec.md Clarifications with a message id. Both are open on 2026-11-12. See plan.md.

**Backlog**: VISION-BUYER-EXPERIENCE-PLAN

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to
- A test task is never optional. It is written to fail before the implementation task it constrains

## Phase 1: Setup

**Purpose**: Confirm the slice adds no dependency.

- [ ] T001 Record in the implementation PR that `package.json` and the lockfile are unchanged, per plan.md. This is a check, not a behaviour change. No new package is installed.

---

## Phase 2: Foundational (blocks all stories)

**Purpose**: The state machine, the assembly rules, and the additive tables.

**Independent of a story**: no buyer-facing behaviour until a story phase lands.

### Tests (required; must fail before the matching implementation)

- [ ] T002 [P] Write a failing test in `packages/core/src/problem-room-state.test.ts` for FR-010's status rules: `edit` stays `draft`, `release` moves `draft` to `released`, a second `release` is refused, a buyer event cannot release, an unknown stored status loads as `draft`.
- [ ] T004 [P] Write a failing test in `packages/core/src/problem-room.test.ts` for FR-001, FR-002 and FR-012: no template means unavailable; an illustrative, unreviewed, revoked, expired, stale, internal-only or channel-excluded proof is refused; a cleared proof is allowed; a later block means the proof is not evidence.
- [ ] T006 [P] Write a failing test in `packages/db/src/problem-room.test.ts` for FR-014: the new migration creates the template, binding, assumption, calculator-open and brief tables, and a round trip does not insert or delete `share_questions`.
- [ ] T008 Write a failing repository test in `packages/db/src/repos/problem-room.test.ts` that a replaced in-range assumption keeps one row per buyer (FR-004, FR-005) and that a missing row is not stored as zero. (depends on T007)

### Implementation (only after the named test is red)

- [ ] T003 Implement the pure transition in `packages/core/src/problem-room-state.ts` after T002 has failed. One writer of `released`, as data-model.md describes. (depends on T002)
- [ ] T005 Implement assembly rules in `packages/core/src/problem-room.ts` after T004 has failed. Call the existing `rightsVerdict`. Do not add a second rights decision. (depends on T004)
- [ ] T007 Add `packages/db/migrations/0006_problem_room.sql` and the matching `packages/db/src/schema.ts` tables after T006 has failed. Do not rewrite `0005_screening_rooms.sql`. (depends on T006)
- [ ] T009 Implement `packages/db/src/repos/problem-room.ts` after T008 has failed. (depends on T007, T008)

**Checkpoint**: Core rules and tables exist. No route is public yet.

---

## Phase 3: User Story 1 - Approved problem and cleared proof (Priority: P1)

**Goal**: A buyer sees a problem room only when one template is approved and one cleared proof is bound.

**Independent Test**: No template shows an unavailable room. A synthetic cleared proof shows the problem and the recorded caveats. An illustrative proof is refused.

### Tests for User Story 1 (required; write them to fail first)

- [ ] T010 [P] [US1] Write a failing test in `apps/api/test/problem-room.test.ts` for FR-001, FR-002, FR-003, FR-012 and FR-016: unavailable without a template; bind refused for a proof that is not cleared; a cleared synthetic proof returns the problem and the caveats; a non-synthetic record is refused while content and counsel are OPEN; approve and bind write an audit entry that does not contain a buyer value.
- [ ] T012 [P] [US1] Write a failing test in `apps/web/src/components/viewer/problem-room.test.tsx` for SC-004 and FR-003: unavailable copy is the existing unavailable room, and an available room shows the problem and the caveats with no extra tagline.

### Implementation for User Story 1

- [ ] T011 [US1] Extend `apps/api/src/routes/shares.ts` and `apps/api/src/routes/public-share.ts` with the staff approve/bind actions and the buyer read, after T010 has failed. (depends on T003, T005, T009, T010)
- [ ] T013 [US1] Show the problem and the proof in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T012 has failed. No new tagline. (depends on T011, T012)

**Checkpoint**: User Story 1 is testable with synthetic data. The calculator does not save yet.

---

## Phase 4: User Story 2 - Assumptions stay unknown until the buyer saves them (Priority: P2)

**Goal**: An in-range save is remembered for that buyer. Everything else stays unknown. No result is computed. The screening metric matches SC-003.

**Independent Test**: The five calculator scenarios in spec.md User Story 2, plus the metric's empty and error states.

### Tests for User Story 2 (required; write them to fail first)

- [ ] T014 [P] [US2] Extend `apps/api/test/problem-room.test.ts` with a failing test for FR-004, FR-005, FR-006, FR-007, FR-008, FR-009 and SC-006: no configured retention rule stores nothing; a test-only rule allows an in-range save; an out-of-range save leaves the stored value unchanged; the other buyer receives no value; a refused-analytics buyer can save once a rule exists and no watch event is written; `share_questions` is unchanged (FR-014).
- [ ] T016 [P] [US2] Extend `apps/web/src/components/viewer/problem-room.test.tsx` with a failing test for FR-006, FR-015 and SC-002: an unsaved assumption renders as unknown, no result and no return figure are rendered, and the string "6 6 6" is absent.
- [ ] T018 [P] [US2] Write a failing test in `apps/web/src/routes/screening-detail.test.tsx` for FR-013 and SC-003: error shows no number; a window with no opens shows "no rooms in this window" and no rate; a window with opens and no saves shows 0 and the denominator; 30-day and 90-day figures are separate; the as-of time is shown. The figure is not asserted on `apps/web/src/routes/admin/analytics.tsx`.

### Implementation for User Story 2

- [ ] T015 [US2] Implement assumption save and replace in `apps/api/src/routes/public-share.ts` and `packages/db/src/repos/problem-room.ts` after T014 has failed. Production stores nothing until a retention rule is configured. (depends on T011, T014)
- [ ] T017 [US2] Implement the assumption form in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T016 has failed. (depends on T015, T016)
- [ ] T019 [US2] Implement the metric on `apps/web/src/routes/screening-detail.tsx` and the staff read in `apps/api/src/routes/shares.ts` after T018 has failed. Do not add it to the watch-analytics page. (depends on T015, T018)

**Checkpoint**: User Stories 1 and 2 work. The brief is not released yet.

---

## Phase 5: User Story 3 - Champion brief without a send (Priority: P3)

**Goal**: The buyer edits a draft. Staff release that buyer's brief. Nothing is sent.

**Independent Test**: Another viewer cannot see the draft. Release leaves the dev outbox unchanged. A second release is refused.

### Tests for User Story 3 (required; write them to fail first)

- [ ] T020 [P] [US3] Extend `apps/api/test/problem-room.test.ts` with a failing test for FR-007, FR-009, FR-010, FR-011, FR-012 and SC-005: no retention rule stores no brief; with a test-only rule the buyer edits a draft; the other viewer does not receive it; staff release once and the dev outbox count stays the same; a second release is refused; the buyer cannot release; a later rights block means the brief is not returned as evidence; the audit entry for release contains no brief text.
- [ ] T022 [P] [US3] Extend `apps/web/src/components/viewer/problem-room.test.tsx` with a failing test for FR-011: the owner sees the draft, and a payload for a different buyer does not render it.

### Implementation for User Story 3

- [ ] T021 [US3] Implement draft edit and staff release in `apps/api/src/routes/public-share.ts` and `apps/api/src/routes/shares.ts` after T020 has failed. Release calls the pure transition from T003. It does not call a mailer. (depends on T015, T020)
- [ ] T023 [US3] Implement the draft and released brief in `apps/web/src/routes/viewer/ScreeningRoom.tsx` after T022 has failed. (depends on T021, T022)

**Checkpoint**: All three stories are independently testable with synthetic data.

---

## Phase 6: Cross-cutting

- [ ] T024 [P] Add the brief machine to the inventory in `docs/state-machines.md` as a new row that references `packages/core/src/problem-room-state.ts`. Do not copy `STATE-MACHINE-STANDARD.md` or the existing inventory into the spec. Do this in the implementation change, not in the spec-only commit. (depends on T003)
- [ ] T025 Run the journey in `specs/001-buyer-experience/quickstart.md`, including the existing `e2e/rooms.spec.ts` question path, and record each step as pass or NOT RUN. (depends on T013, T017, T019, T023)

---

## Dependencies & Execution Order

### Phase Dependencies

- Setup has no code dependency.
- Foundational blocks every story.
- User Story 1 has no dependency on User Story 2 or 3.
- User Story 2 depends on the buyer read from User Story 1.
- User Story 3 depends on the buyer row from User Story 2 so the brief can quote saved values.
- T025 depends on the stories it exercises.

### Within Each User Story

- A failing test MUST precede each implementation task. Tests are never optional.
- T003 after T002. T005 after T004. T007 after T006. T008 after T007. T009 after T008.
- T011 after T010. T013 after T012. T015 after T014. T017 after T016. T019 after T018. T021 after T020. T023 after T022.

### Parallel Opportunities

- T002, T004 and T006 touch different files and may run together.
- T010 and T012 may run together. T014, T016 and T018 may run together. T020 and T022 may run together.

## Implementation Strategy

The MVP is User Story 1: a room that stays shut until a cleared proof is bound. User Story 2 adds the calculator. User Story 3 adds the brief. Do not deploy. An admin deploys, and only after the gates in the header of this file.

## Notes

- Production retention for calculator entries and brief text stays OPEN (owner). A test-only rule is not that answer.
- "6 6 6" stays unknown. T016 asserts it is absent. It does not assign a meaning.
- This list does not authorize implementation. Q4 in spec.md Clarifications is still OPEN.
