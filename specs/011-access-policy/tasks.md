---
description: 'Task list for the access-policy refactor'
---

# Tasks: One access policy for playback and knowledge

**Input**: Design documents from `/specs/011-access-policy/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [inventory.md](inventory.md). PR #34 head `e091703e` and PR #39 head `7d62e043` are on `main` before T003. They are not merged by these tasks.

**Tests**: A failing test task precedes each implementation task. Tests are never optional.

**Organization**: Tasks follow the slices in plan.md. One slice owns one set of files.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 playback bytes, US2 knowledge, US3 lifecycle table
- A test task is expected to fail before the implementation task under it

## Phase 1: Setup

**Purpose**: The planning documents. No production source.

- [x] T001 Write `specs/011-access-policy/inventory.md` from `main` `d9e049a9` and from heads `e091703e` and `7d62e043`
- [x] T002 Write `specs/011-access-policy/spec.md`, `plan.md`, and `tasks.md`, and add the lifecycle section to `docs/state-machines.md`

**Checkpoint**: Docs only. `git diff` against `d9e049a9` contains no file under `apps/`, `packages/`, or `e2e/` except `docs/state-machines.md`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The pure module, called by nobody yet.

**Critical**: T004 starts only after T003 has failed for the reason T003 names.

- [ ] T003 [US3] Add `packages/core/src/access-policy.ts` as an always-allow stub (`decideAccess` returns `allow`, `deriveLifecycle` returns `active`, the transition returns the active state) and `packages/core/src/access-policy.test.ts` encoding the decision table and the transition table from `spec.md`. Export the stub from `packages/core/src/index.ts`. The test names every state and action pair, the 14 rejected-input cells, the check order (one input that fails authenticate, tenant, visibility, and validation together), the prefix-mismatch 404, and the boundary rows: `erased`, `erased:<id>`, `erased@buyer.test`, `disabledAt` null and `0`, `expiresAt === now`, revoked beating expired, empty domain lock, absent viewer id, and an event that is not in the transition table. No `skip` and no `only`. Run `npm test -w @vision/core -- src/access-policy.test.ts` and record the assertion failure. The failure is the stub returning `allow`. A missing file is not the red.
- [ ] T004 [US3] Replace the stub in `packages/core/src/access-policy.ts` with `deriveLifecycle`, `decideAccess`, and the transition function built on `rejectTransition` / `allowTransition` from `packages/core/src/state-machine.ts`. Order inside `decideAccess`: authenticate (including `disabled` and `erased`), tenant, visibility or role, prefix mismatch as `not_found` only after allow, then validation. Exhaustive switches. Unknown and the 14 rejected-input cells are `forbidden`. No import from `apps/api`, `packages/db`, or a Worker API. Re-run T003 until it passes. Nothing else imports the module.

**Checkpoint**: HTTP behaviour is unchanged. The core test passes.

---

## Phase 3: User Story 1 - Playback bytes (Priority: P1)

**Goal**: The three byte routes call `decideAccess`. The rendition playlist stops returning 400 before that call when access is withdrawn.

**Independent Test**: #34's segment file plus the new rendition file.

### Tests for User Story 1

- [ ] T005 [US1] Add `apps/api/test/rendition-access-order.test.ts`. Synthetic grant, then erase or disable or set `revoked_at`, then `GET /api/play/{grant}/nope/index.m3u8`. Expect 403, the uniform JSON body, and `Cache-Control: no-store`. A second case: the same shape while access holds, expect 400 `Invalid rendition`. A third case: email exactly `erased:<id>` refuses the segment and both manifests with that same 403. A fourth case: published HLS prefix mismatch is 404, not 403. Run it and record the withdrawn rendition case failing with 400. The live-access case may already be 400; record that result and do not weaken it.

### Implementation for User Story 1

- [ ] T006 [US1] Change `apps/api/src/routes/playback.ts` so master, rendition, and segment load the #34 facts and call `decideAccess`. Remove `authorizeSubject` and `authorizeAdminPreview`. Keep `denied()` as the only access body. On the rendition route, call the function before the `/^\d{3,4}p$/` test. On the segment route, keep the access decision before the shape test (#34's order). A published prefix mismatch stays 404. Do not edit `grantContext`. Do not edit `segment-revoke.test.ts` or the #34 expectations in `library.test.ts`. Re-run T005 until it passes, then run `npm test -w @vision/api -- test/segment-revoke.test.ts test/library.test.ts test/admin-portal.test.ts`. Re-run #34's mutants and record each one failing the segment file. Slice 1 does not merge without this task.

**Checkpoint**: US1 is done when T005 and the #34 net are green. Stop if the #34 net is red.

---

## Phase 4: User Story 2 - Knowledge (Priority: P1)

**Goal**: Delete, and then the other knowledge handlers, call `decideAccess` without changing #39's HTTP results.

**Independent Test**: #39's delete file and the scope file.

### Tests for User Story 2

- [ ] T007 [US2] Extend `packages/core/src/access-policy.test.ts` with the knowledge rows: other tenant, other owner, unknown id, owner, actual Admin, custom platform-admin flag false, non-owner read of an external item (allow for read, `not_found` for delete). Run it and record the knowledge rows failing if T004's table did not include them yet. Do not add an API test that expects 403 on delete.

### Implementation for User Story 2

- [ ] T008 [US2] Recommendation, not scheduled while the SQL predicate is the guard (`admin-knowledge.ts:135` on `7d62e043`). Either drop this task, or do only I-1: remove the unused `scope` argument and the `'forbidden'` return from `deleteKnowledgeItem`. Do not add a second HTTP decision. There is no new red assertion. The mutant, if I-1 is done, is to map `'forbidden'` to HTTP 403 again and watch `knowledge-delete.test.ts` fail. The predicate stays in the query either way.
- [ ] T009 [US2] Point create, list, search, and detail at `decideAccess` only after T004, and only with mutant evidence: removing `scopeSql` must fail `knowledge-scope.test.ts`. Keep the SQL. Bad filters stay 400 for an in-section caller. This task is not part of the slice-1 draft.

**Checkpoint**: US2 is done when those three files are green and a non-ULID delete is still `Not found`.

---

## Phase 5: Issuance (dropped)

Slice 5 is dropped. Calling the policy from the grant-issuance routes, while requiring that no status change, is not a guard. `library.ts`, `public-share.ts`, and `admin-review.ts` stay on their current checks. T010 and T011 are not tasks.

---

## Phase 6: Polish

- [ ] T012 [P] Run `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm test`. Record each exit code in the slice notes. Do not deploy. Do not run a remote migration.
- [ ] T013 Confirm `git diff` against the merge of #34 and #39 does not modify `packages/db/src/repos/viewers.ts` `grantContext`, `packages/core/src/rate-limit.ts`, or the `'forbidden'` HTTP mapping of knowledge delete.

---

## Dependencies & Execution Order

### Phase Dependencies

- Phase 1 is this branch.
- Phase 2 depends on #34 and #39 being on `main`. T003 before T004.
- Phase 3 depends on Phase 2. T005 before T006.
- Phase 4 depends on Phase 2. T007 before T008. T008 before T009, because both edit `admin-knowledge.ts` and T008 owns the delete path.
- Phase 5 is dropped.
- Phase 6 depends on the slices that were actually implemented. Slice 1's draft pull request merges only together with slice 2 (T006).

### Parallel Opportunities

- T003 is the only Phase 2 test; it is not parallel with T004.
- T005 can be written while T004 is in review, in a different file.
- T007 edits the core test and is not parallel with T004.
- Slice 5 has no commits. Issuance files are not edited.

## Implementation Strategy

1. Phase 1 is the planning branch. Stop there for this change.
2. After #34 and #39 land, Phase 2 adds the function with a red test first.
3. Phase 3 is the only HTTP behaviour change. Validate it alone.
4. Phase 4, if it is started later, moves callers only with the mutant in T009. Phase 5 is not started.
5. Do not start Phase 3 by copying #34's diff. That diff is already the baseline.
6. The slice-1 pull request stays a draft until T006 is in the same merge.

## Notes

- Slice owners are exclusive. `playback.ts` is T006. Issuance files are not a slice. T008 is a recommendation. T009 is later than this draft.
- `apps/api/src/app.ts` body-limit order is not a task. The anonymous oversized upload stays **OPEN (owner)**.
- A test task that is already covered by #34 or #39 is not re-added. T005 is the rendition case those PRs do not contain.
