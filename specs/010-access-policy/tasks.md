---
description: 'Task list for the access-policy refactor'
---

# Tasks: One access policy for playback and knowledge

**Input**: Design documents from `/specs/010-access-policy/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [inventory.md](inventory.md). PR #34 head `e091703e` and PR #39 head `7d62e043` are on `main` before T003. They are not merged by these tasks.

**Tests**: A failing test task precedes each implementation task. Tests are never optional.

**Organization**: Tasks follow the slices in plan.md. One slice owns one set of files.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 playback bytes, US2 knowledge, US3 lifecycle table
- A test task is expected to fail before the implementation task under it

## Phase 1: Setup

**Purpose**: The planning documents. No production source.

- [x] T001 Write `specs/010-access-policy/inventory.md` from `main` `d9e049a9` and from heads `e091703e` and `7d62e043`
- [x] T002 Write `specs/010-access-policy/spec.md`, `plan.md`, and `tasks.md`, and add the lifecycle section to `docs/state-machines.md`

**Checkpoint**: Docs only. `git diff` against `d9e049a9` contains no file under `apps/`, `packages/`, or `e2e/` except `docs/state-machines.md`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The pure module, called by nobody yet.

**Critical**: T004 starts only after T003 has failed for the reason T003 names.

- [ ] T003 [US3] Add `packages/core/src/access-policy.test.ts` encoding the decision table and the transition table from `spec.md`. Include the boundary rows: `erased`, `erased:<id>`, `erased@buyer.test`, `disabledAt` null and `0`, `expiresAt === now`, revoked beating expired, empty domain lock, absent viewer id, and an event that is not in the transition table. Run `npm test -w @vision/core -- src/access-policy.test.ts` and record the failure. The failure is the missing module, or assertions that fail because the module is a stub. Do not skip the test.
- [ ] T004 [US3] Add `packages/core/src/access-policy.ts` with `deriveLifecycle`, `decideAccess`, and the transition function built on `rejectTransition` / `allowTransition` from `packages/core/src/state-machine.ts`. Export it from `packages/core/src/index.ts`. Order inside `decideAccess`: authenticate, tenant, visibility or role, and validation only after `allow`. No import from `apps/api`, `packages/db`, or a Worker API. Re-run T003 until it passes. Run `npm test -w @vision/api -- test/segment-revoke.test.ts test/knowledge-delete.test.ts` once those files exist on `main`, and leave them green.

**Checkpoint**: HTTP behaviour is unchanged. The core test passes.

---

## Phase 3: User Story 1 - Playback bytes (Priority: P1)

**Goal**: The three byte routes call `decideAccess`. The rendition playlist stops returning 400 before that call when access is withdrawn.

**Independent Test**: #34's segment file plus the new rendition file.

### Tests for User Story 1

- [ ] T005 [US1] Add `apps/api/test/rendition-access-order.test.ts`. Synthetic grant, then erase or disable or set `revoked_at`, then `GET /api/play/{grant}/nope/index.m3u8`. Expect 403, the uniform JSON body, and `Cache-Control: no-store`. A second case: the same shape while access holds, expect 400 `Invalid rendition`. Run it and record the withdrawn case failing with 400. The live-access case may already be 400; record that result and do not weaken it.

### Implementation for User Story 1

- [ ] T006 [US1] Change `apps/api/src/routes/playback.ts` so master, rendition, and segment load the #34 facts and call `decideAccess`. Keep `denied()` as the only access body. On the rendition route, call the function before the `/^\d{3,4}p$/` test. On the segment route, keep the function before the shape test (#34's order). Do not edit `grantContext`. Do not edit `segment-revoke.test.ts` or the #34 expectations in `library.test.ts`. Re-run T005 until both cases pass, then run `npm test -w @vision/api -- test/segment-revoke.test.ts test/library.test.ts`.

**Checkpoint**: US1 is done when T005 and the #34 net are green. Stop if the #34 net is red.

---

## Phase 4: User Story 2 - Knowledge (Priority: P1)

**Goal**: Delete, and then the other knowledge handlers, call `decideAccess` without changing #39's HTTP results.

**Independent Test**: #39's delete file and the scope file.

### Tests for User Story 2

- [ ] T007 [US2] Extend `packages/core/src/access-policy.test.ts` with the knowledge rows: other tenant, other owner, unknown id, owner, actual Admin, custom platform-admin flag false, non-owner read of an external item (allow for read, `not_found` for delete). Run it and record the knowledge rows failing if T004's table did not include them yet. Do not add an API test that expects 403 on delete.

### Implementation for User Story 2

- [ ] T008 [US2] In the delete handler of `apps/api/src/routes/admin-knowledge.ts`, keep `idParam`, keep `findDeletableKnowledgeItem` with its tenant and owner predicate, and pass the hit or the miss to `decideAccess`. A miss stays 404 `Knowledge item not found`. A hit still deletes objects, then rows, then the same audit entry. Do not pass a scope into `deleteKnowledgeItem`. Do not map `'forbidden'` to HTTP 403. Run `npm test -w @vision/api -- test/knowledge-delete.test.ts test/knowledge-scope.test.ts`.
- [ ] T009 [US2] Point create, list, search, and detail in the same file at `decideAccess`, after the section gate and after the scoped loader, and before a filter throws 400. Keep `scopeSql` and `findKnowledgeById`'s scope argument. Bad kind, label, year, and over-long query stay 400 for an in-section caller. Run `npm test -w @vision/api -- test/knowledge-scope.test.ts test/knowledge-auth.test.ts test/knowledge-search.test.ts`.

**Checkpoint**: US2 is done when those three files are green and a non-ULID delete is still `Not found`.

---

## Phase 5: User Story 3 - Issuance stays put (Priority: P2)

**Goal**: Grant issuance may call `deriveLifecycle` and must not change a status.

**Independent Test**: The existing grant tests. No new expected status.

### Tests for User Story 3

- [ ] T010 [US3] Before editing issuance handlers, run `npm test -w @vision/api -- test/library.test.ts test/public-share.test.ts test/admin-portal.test.ts` and record a green baseline. If the baseline is red for a reason outside this refactor, stop and do not edit the handlers.

### Implementation for User Story 3

- [ ] T011 [US3] In `apps/api/src/routes/library.ts` (`POST /api/videos/:id/playback-grant`), `apps/api/src/routes/public-share.ts` (`POST .../playback-grant`), and `apps/api/src/routes/admin-review.ts` (`POST /api/admin/versions/:versionId/playback-grant`), call `deriveLifecycle` only as a guard that returns the handler's existing error for that fact. Do not send the uniform grant body. Do not replace 410, 401, or `access_limited`. Re-run T010. If any status changed, revert T011.

**Checkpoint**: Issuance tests match the T010 baseline.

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
- Phase 5 depends on Phase 2 and on a green T010 baseline. It does not depend on Phase 3 or Phase 4.
- Phase 6 depends on the slices that were actually implemented.

### Parallel Opportunities

- T003 is the only Phase 2 test; it is not parallel with T004.
- T005 can be written while T004 is in review, in a different file.
- T007 edits the core test and is not parallel with T004.
- T011's three route files can be three commits, one file each, each reverted on its own if that file's tests move.

## Implementation Strategy

1. Phase 1 is the planning branch. Stop there for this change.
2. After #34 and #39 land, Phase 2 adds the function with a red test first.
3. Phase 3 is the only HTTP behaviour change. Validate it alone.
4. Phase 4 and Phase 5 move callers. Each stops if the regression net goes red.
5. Do not start Phase 3 by copying #34's diff. That diff is already the baseline.

## Notes

- Slice owners are exclusive. `playback.ts` is T006. The knowledge delete handler is T008. The other knowledge handlers are T009. Issuance files are T011.
- `apps/api/src/app.ts` body-limit order is not a task. The anonymous oversized upload stays **OPEN (owner)**.
- A test task that is already covered by #34 or #39 is not re-added. T005 is the rendition case those PRs do not contain.
