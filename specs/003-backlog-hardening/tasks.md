# Tasks: Backlog hardening collision gate

**Input**: Design documents from `/specs/003-backlog-hardening/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/collision-record.md, quickstart.md

**Tests**: No product test tasks. A failing test for rights dates or overlapping sign-in codes would edit a file an open pull request already changes, or would add a new module. plan.md records that limit under constitution principle V. The check for this story is the diff in quickstart.md.

**Organization**: One user story. There is no second story, because the three candidates did not survive the collision gate.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1)
- Include exact file paths in descriptions

## Path Conventions

- Spec packet: `specs/003-backlog-hardening/`
- No `src/` or test path is added

## Phase 1: Setup

**Purpose**: Confirm the spec directory is the feature the specify command created

- [ ] T001 Confirm `specs/003-backlog-hardening/spec.md` exists, names the collision gate, and lists FR-001 through FR-006

---

## Phase 2: Foundational

**Purpose**: The collision outcomes exist before anyone treats a candidate as work

**Critical**: No confirmation of a single candidate starts until the three outcomes are in the research note

- [ ] T002 Confirm `specs/003-backlog-hardening/research.md` records `rights-dates` as dropped, `deploy-note` as dropped, and `sign-in-overlap` as deferred

**Checkpoint**: Outcomes are written. Product files are still untouched.

---

## Phase 3: User Story 1 - See which backlog items were left undone (Priority: P1)

**Goal**: A reviewer can match each candidate to one outcome, and the product matches the starting revision

**Independent Test**: Follow `specs/003-backlog-hardening/quickstart.md`. The diff names only paths under `specs/003-backlog-hardening/`.

### Verification for User Story 1

- [ ] T003 [P] [US1] Confirm `rights-dates` in `specs/003-backlog-hardening/research.md` is dropped because `packages/core/src/rooms.ts` is changed by pull requests 7 and 8
- [ ] T004 [P] [US1] Confirm `deploy-note` in `specs/003-backlog-hardening/research.md` is dropped because `docs/deploy-cloudflare.md` is changed by pull request 6
- [ ] T005 [P] [US1] Confirm `sign-in-overlap` in `specs/003-backlog-hardening/research.md` is deferred because pull request 10 changes `packages/core/src/otp.ts`, `packages/core/src/otp.test.ts`, `packages/db/src/otp-store.ts`, and `packages/db/test/otp-store.test.ts`
- [ ] T006 [US1] Run the diff in `specs/003-backlog-hardening/quickstart.md` and confirm it does not list `packages/core/src/rooms.ts`, `docs/deploy-cloudflare.md`, the OTP paths, `packages/core/src/retention.ts`, `apps/api/src/segment-access.ts`, `apps/api/src/routes/playback.ts`, or `packages/db/migrations/`

**Checkpoint**: User story 1 is independently true. No product commit.

---

## Phase 4: Polish

**Purpose**: Keep the packet complete without editing product code

- [ ] T007 Copy the read-only analyze report to `specs/003-backlog-hardening/analysis.md` after analyze finishes (analyze itself does not write files)
- [ ] T008 Report the packet sha256 of `specs/003-backlog-hardening/` from outside the packet, so the hash is not a line inside a hashed file

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies
- **Foundational (Phase 2)**: Depends on T001
- **User Story 1 (Phase 3)**: Depends on T002
- **Polish (Phase 4)**: Depends on T006

### User Story Dependencies

- **User Story 1 (P1)**: Starts after T002. No other story exists.

### Within User Story 1

- T003, T004, and T005 read the same research note and do not write product files, so they can run together
- T006 runs after those three confirmations, because the diff is the acceptance check for the whole story
- No product test is written before or after these tasks

### Parallel Opportunities

- T003, T004, and T005 can run in parallel
- T001, T002, T006, T007, and T008 are ordered

---

## Parallel Example: User Story 1

```text
T003 Confirm rights-dates dropped in specs/003-backlog-hardening/research.md
T004 Confirm deploy-note dropped in specs/003-backlog-hardening/research.md
T005 Confirm sign-in-overlap deferred in specs/003-backlog-hardening/research.md
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Finish T001 and T002
2. Finish T003, T004, T005, and T006
3. Stop. Do not deploy. Do not merge.

### Incremental Delivery

There is no second increment. Candidates that were dropped or deferred stay out of this branch.

### Parallel Team Strategy

One reviewer can run T003, T004, and T005 together, then T006.

---

## Notes

- [P] tasks read the research note. They do not edit product files.
- Do not check these boxes by editing `packages/core/src/rooms.ts`, `docs/deploy-cloudflare.md`, or the OTP files.
- Commit the spec packet only. One concern per commit: specify, plan, tasks, then the saved analysis.
