# Implementation Plan: One access policy for playback and knowledge

**Branch**: `refactor/access-policy-plan` | **Date**: 2026-11-20 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/011-access-policy/spec.md`

This commit is the plan. It does not change production source. Implementation starts only after PR #34 (`e091703e`) and PR #39 (`7d62e043`) are on `main`.

## Summary

Playback bytes and knowledge items are decided in route handlers, in `authorizeManifest` / `authorizeSubject`, and in the knowledge delete path. Those copies disagree: a 400 can win before the live check, an erased viewer keeps a verifying grant, and a delete can see a row the caller must not know about. #34 and #39 fix the segment route, the erased viewer, and the delete query. This plan puts the decision that remains into one pure function, `decideAccess`, with a fixed order: authenticate, tenant, visibility or role, input validation. Routes keep loading rows and keep the HTTP bodies those two PRs froze. The rendition playlist is the remaining 400-before-access case, and it is the one intentional behaviour change.

## Technical Context

**Language/Version**: TypeScript on Cloudflare Workers, the language the API already runs. Not Rust. Not Go.

**Primary Dependencies**: The existing workspace packages `@vision/core`, `@vision/db`, `@vision/api`. No new package. Transitions use `packages/core/src/state-machine.ts`.

**Storage**: Existing D1 tables. No new column. `segment-revoked` is derived at read. `disabled` is `users.disabled_at`. `erased` is the viewer email marker already written by erase and by retention.

**Testing**: Vitest, the workspace's current runner. The decision table is a loop in `packages/core`. API tests are the in-process Hono tests the repo already uses. No new test dependency.

**Target Platform**: Cloudflare Workers, D1, and R2. The function itself has no platform import.

**Performance Goals**: None added. #34 measured `findPublished` plus `grantContext` at a median of 3 ms over 50 calls on the local D1, and fails that test if the median reaches 30 ms. That number is those two indexed reads, recorded in #34's pull request. It is not re-measured in this plan, and it is not a production latency promise. The pure function adds no query.

**Constraints**: Behaviour stays as #34 and #39 leave it, except the rendition playlist: a withdrawn grant and an illegal rendition name become 403 with the uniform body. Workers bundle stays TypeScript. No secret in source, logs, or fixtures. Synthetic data only.

**Scale/Scope**: Three byte routes, five knowledge routes, three grant-issuance routes. Issuance keeps its current statuses (FR-008). The function does not take over sign-in, consent, bids, or the library audience filter.

### Rust or Go

There is no measured reason to leave TypeScript.

The only number in the related work is #34's local D1 median of 3 ms for the two lookups, with a test ceiling of 30 ms. That cost is the query. It was not compared with Rust or Go, and this repository has no Rust or Go playback benchmark to cite. A second language would be a new toolchain for a function that compares fields and returns a status. Constitution IX forbids new infrastructure inside a spec. The Workers API is TypeScript. `decideAccess` stays a TypeScript module in `packages/core`.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle | Result |
| --- | --- |
| I. Fit the architecture | Pass. The decision is a module in `packages/core`. Loaders stay in `packages/db` and `apps/api`. HTTP stays in `apps/api`. |
| II. One rule, one module | Pass, with the guard in Complexity Tracking. `shareState`, `domainLockAllows`, `hasSection`, `isActualAdmin`, and `scopeForAccount` are not copied. `deleteKnowledgeItem`'s `'forbidden'` return is not wired back to HTTP 403. |
| III. Spec before code | Pass for this commit. The specify CLI is not added. `.specify/feature.json` is not edited, so this plan does not collide with the feature pointer other PRs update. |
| IV. Test first | Pass as a plan. Each production slice in [tasks.md](tasks.md) is preceded by a failing test. This commit adds no production code and no test code. |
| V. Secrets stay in a vault | Pass. The plan names no secret. Logs for an illegal transition carry the machine name and the state, not an email or a grant. |
| VI. Explain the number | Pass. The 3 ms figure is #34's local median, 50 calls, not a production SLO. |
| VII. Quiet interface | Pass. No new UI copy. |
| VIII. Client-facing output is an allowlist | Pass. Knowledge `internal` stays out of another owner's read. Delete stays stricter: a visible row the caller does not own is a 404 miss, as #39 specifies. |
| IX. No new infrastructure | Pass. No new service, column, or language. |
| X. A rule before a model | Pass. No model. |
| XI. Do not invent | Pass. The re-enable question and the oversized-body question stay open. |

Re-check after design: the same gates hold. The function's return is three outcomes plus a validation result that exists only after `allow`. That validation result is the 400 the adapters already emit. It is not a fourth access decision.

## Security & data

### Auth

Byte routes authenticate the grant (`verifyGrant`) and then call `decideAccess`. A null grant is `forbidden` and the adapter sends the uniform body. Staff knowledge routes authenticate in `requireAdmin` (401 when the session is missing, 403 `Admin access required` when the `knowledge` section is missing) before the function runs. Issuance routes keep `requireUser`, `requirePublished`, `requireAdmin`, `viewerContext`, and `assertCan` as they are.

`disabled` refuses a playback grant. `erased` refuses a playback grant. `segment-revoked` refuses a playback grant. All three are the same client body on the byte routes.

Knowledge delete allows the owner and an actual Admin (`isActualAdmin`: seeded Admin role or bootstrap account, `disabled_at` null). A custom `platform.admin` role is not an actual Admin. Preview playback allows `user.role === 'admin'` for a non-deleted version. The function takes those booleans as inputs. It does not collapse them.

### Data

No new stored field. The function sees facts the loader already had to read for #34 and #39: share expiry and `revoked_at`, viewer email, domain lock, invite bit, video status, version id, HLS prefix, `disabledAt`, role, and the knowledge row the scoped query returned. A knowledge row the query withheld is not passed in.

### Privacy and consent

Watch analytics and consent are unchanged. Erase still deletes sessions and writes the marker. The new fact is that a grant minted before the erase fails the next byte request, which #34 already implements. This plan keeps that check inside the one function so a later route cannot skip it.

### Retention

The retention job already writes `erased:<id>`. Derivation treats that the same as `erased`. No retention period is set or changed. Re-enable clears `disabledAt` and leaves the revoked shares revoked. An unexpired playback grant for that user plays again: 300 seconds in the browser, up to 4 hours when the grant was native. Restoring the shares is not part of re-enable. It would be a separate audited action and a separate HIGH debate.

### Migration

No schema migration. Records already stored keep their meaning: `disabled_at`, `revoked_at`, `expires_at`, and the email marker.

### Audit

`knowledge.delete` stays one row with ids and the action name, and only after the decision is `allow`. A refused delete writes nothing, as #39 tests. Illegal lifecycle transitions are logged with machine, from-state, event, and reason. They are not audit rows and they carry no address.

### Provider changes

None. No MCP call, no mailbox, no model.

### Sentinel review

NOT RUN. This document is the plan. Sentinel has not reviewed it.

## Rollback

Each slice is one revert. Nothing in the plan writes a migration, so there is no down migration. An administrator deploys a rollback. This plan does not.

After a revert of the playback slice, byte routes behave as #34 left them: segments re-check the live row, erased viewers are refused, and the rendition playlist again returns 400 before that check. Rotating `PLAYBACK_SECRET` still invalidates outstanding grants. That rotation is an operator action, not part of the slice.

After a revert of the knowledge slice, delete behaves as #39 left it: the scoped query and the 404. The `'forbidden'` branch in `deleteKnowledgeItem` stays unwired.

## Test plan

Tests are required. The commands below are what a later slice runs. They are NOT RUN in this commit.

| When | Command | What it proves |
| --- | --- | --- |
| After the core module exists | `npm test -w @vision/core -- src/access-policy.test.ts` | Every decision-table row, the derivation boundaries, and a rejected transition |
| After the playback slice | `npm test -w @vision/api -- test/segment-revoke.test.ts test/library.test.ts` | #34 stays green, and the new rendition case is 403 when withdrawn and 400 when access holds |
| After the knowledge slice | `npm test -w @vision/api -- test/knowledge-delete.test.ts test/knowledge-scope.test.ts test/knowledge-auth.test.ts` | #39 stays green. Anonymous stays 401. A member stays 403. A non-ULID stays `Not found` |
| Before calling the work done | `npm run typecheck` and `npm run lint` and `npm run format:check` and `npm test` | Constitution delivery gate |

#34's file and #39's file are the regression net. A slice that needs one of them to go red has undone that PR and stops.

Red-first for the one new HTTP behaviour: the rendition test is committed and seen failing before `playback.ts` is edited. The core table test is committed and seen failing before `decideAccess` returns the table.

## Project Structure

### Documentation (this feature)

```text
specs/011-access-policy/
├── inventory.md    # routes, order, statuses, quoted inconsistencies
├── spec.md         # this feature's behaviour, diagrams, lifecycle, decision table
├── plan.md         # this file
└── tasks.md        # red-first slices
```

`research.md`, `data-model.md`, `quickstart.md`, and `contracts/` are not added. The inventory is the research. The decision table is the contract. The lifecycle is not a new stored model.

### Source Code (repository root)

```text
packages/core/src/access-policy.ts          # decideAccess, deriveLifecycle, transition
packages/core/src/access-policy.test.ts     # table loop and boundaries
packages/core/src/index.ts                  # re-export the module
apps/api/src/routes/playback.ts             # load facts, call decideAccess, keep #34 bodies
apps/api/src/routes/admin-knowledge.ts      # scoped loaders stay, call decideAccess
apps/api/test/rendition-access-order.test.ts  # the one new HTTP case
docs/state-machines.md                      # row 27 and the machine, added by this plan
```

Issuance files (`library.ts`, `public-share.ts`, `admin-review.ts`) stay as they are. Slice 5 is dropped. Calling `decideAccess` there, while also requiring that no status change, is not a guard. FR-008 keeps the issuance responses. There is no new fact those handlers fail to check without changing a status.

`packages/db/src/repos/knowledge.ts` is not given a second delete decision. `packages/db/src/repos/viewers.ts` `grantContext` stays the #34 select.

**Structure Decision**: `packages/core` holds the pure policy because constitution I puts domain rules there and forbids a platform import. `apps/api` remains the only HTTP adapter. `packages/db` remains the only SQL.

## Slices

Each slice owns the files in its row. A slice does not edit another slice's files. #34 tests (`segment-revoke.test.ts`, and the #34 edits inside `library.test.ts`) and #39 tests (`knowledge-delete.test.ts`, and the three delete assertions in `knowledge-scope.test.ts`) stay green for every slice. They are run, not rewritten.

| Slice | Owns | Risk | Rollback | Regression net | Behaviour change |
| --- | --- | --- | --- | --- | --- |
| 0 | `specs/011-access-policy/*`, the added section of `docs/state-machines.md` | None. Docs only. | Revert the docs commit. | Not applicable. No production code. | None. The directory was `010` and is now `011`, because `010` is already used by open PRs #27 and #30. |
| 1 | `packages/core/src/access-policy.ts`, `packages/core/src/access-policy.test.ts`, the one export line in `packages/core/src/index.ts` | Low. Nothing calls it yet. | Revert the two commits (stub, then implementation). | The core table test. #34 and #39 files are not imported by it. | None at HTTP. The red commit is an always-allow stub. The test fails on the table, not on a missing file. |
| 2 | `apps/api/src/routes/playback.ts`, `apps/api/test/rendition-access-order.test.ts`, and one erased-`<id>` HTTP test | High. This is the byte route. A wrong `allow` serves a segment. | Revert the commit. No migration. Operators can still rotate `PLAYBACK_SECRET`. | `segment-revoke.test.ts`, the HLS cases in `library.test.ts`, `admin-portal.test.ts` lines 159–172 (a grant is 403 once that user is no longer an admin), and a new test that an email `erased:<id>` is 403 on the segment and both manifests. Re-run #34's mutants: viewer id on the join, missing access row treated as allowed, `shareState`, expiry only, room close only, domain lock, published-version gate, deleted-video check, staff `disabledAt`. | Rendition playlist: withdrawn grant and illegal name become 403 uniform. Published HLS prefix mismatch stays 404. `authorizeSubject` and `authorizeAdminPreview` are removed; `decideAccess` is the only decision. Every other playback status stays as #34 left it. |
| 3 | Recommendation only. The delete handler in `apps/api/src/routes/admin-knowledge.ts` | High if someone wires a second decision. | Do not start it as specified below. | `knowledge-delete.test.ts` and the delete cases in `knowledge-scope.test.ts`. | None while the recommendation stands. |
| 4 | The other handlers in `apps/api/src/routes/admin-knowledge.ts` (create, list, search, detail), later than this PR | Medium. Search could omit `scopeSql` and return an internal item. | Revert the commit. | `knowledge-scope.test.ts`, `knowledge-auth.test.ts`, `knowledge-search.test.ts`. Mutant, because a new HTTP assertion would already be green: delete `scopeSql` and those tests must fail. | None. Bad filters stay 400 for an in-section caller. |
| 5 | Dropped. No files. | None. | Not started. | The issuance tests stay the baseline. They are not a slice. | None. |

Slice 1 and slice 2 merge together. The slice-1 pull request stays a draft until slice 2 is on it, or until the two are merged as one. A draft that contains only the unused function does not merge alone. T006 removes `authorizeSubject` and `authorizeAdminPreview`.

Slice 2 is the only slice with a behaviour change, and the spec names it.

Slice 3 is not a red-first wiring. The guard is already the SQL predicate #39 adds (`admin OR owner_user_id` in the `WHERE`, `admin-knowledge.ts:135` on `7d62e043`). Calling `decideAccess` after that query does not add a check. Recommendation: drop slice 3, or fold in #39's I-1 cleanup and nothing else. I-1 is the unused `scope` argument of `deleteKnowledgeItem`, which can still return `'forbidden'` (`packages/db/src/repos/knowledge.ts:308-311`) even though the route no longer passes a scope. Deleting that argument removes a second decision. It does not change the HTTP result. If that cleanup is done, the mutant is: restore the `'forbidden'` return and map it to HTTP 403, and `knowledge-delete.test.ts` must fail. This plan does not do the cleanup.

Slice 5 is dropped. The earlier text said to call the policy for facts the route had not answered, and also said no status may change. A call that cannot change a status is not a guard. Issuance already returns 401, 403, 404, and 410 on its own.

The knowledge body-limit middleware (`app.ts:51-53` and `app.ts:76-77`) is not a slice. Recommendation, with no code change: an anonymous oversized upload should be 401, by running session and `requireAdmin` before the limit, which is FR-002's order. The same question applies to the global JSON 413 (`app.ts:46-49`, registered at `app.ts:74-80`). Both stay where they are until an owner accepts the recommendation.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| Adapters still choose the HTTP message | #34 froze one playback body. Knowledge 404 uses a different message. Issuance uses 410 and `access_limited`. FR-003 and FR-008 require those bodies. | One message for every 403 would change issuance and the room, which the regression net forbids. The decision is still one function. The message table is fixed in the spec. |

No constitution principle is waived. The message split is the existing contract, kept on purpose.

## Phase 0 and Phase 1

Phase 0 research is [inventory.md](inventory.md). It quotes main at `d9e049a9` and the two heads. No extra research file.

Phase 1 design is the decision table and the lifecycle in [spec.md](spec.md), and row 27 in `docs/state-machines.md`. No data-model file: the lifecycle adds no column. No contract directory: the table is the contract. No quickstart: there is no new command.

Implementation order is the slice table. Slice 0 is the docs. Slice 1 is the unused function and is drafted together with the promise that slice 2 lands in the same merge. Slice 5 is not scheduled.
