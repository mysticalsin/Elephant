# Feature Specification: One access policy for playback and knowledge

**Feature Branch**: `refactor/access-policy-plan`

**Spec directory**: `specs/011-access-policy`

**Created**: 2026-11-20

**Status**: Draft

**Input**: User description: "One pure access policy for video playback and Knowledge actions. The decision is allow, 404, or 403. The check order is authenticate, then tenant scope, then visibility or role, then input validation. Design around PR #34 (`e091703e`) and PR #39 (`7d62e043`), which land first."

The code quoted here is the authority for behaviour that already shipped or that those two heads add. This spec does not replace either head. The inventory is [inventory.md](inventory.md). Base commit: `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`.

## Clarifications

### Session 2026-11-20

- **Q: Where does the decision live?** → A: One pure function in `packages/core`. It imports no platform, no database, and no Worker API. Routes load facts and pass them in. `shareState`, `domainLockAllows`, `hasSection`, and `isActualAdmin` stay the single rules they already are. The function calls the two pure ones or receives their results. It does not reimplement them.
- **Q: What do #34 and #39 already finish?** → A: #34 refuses the next segment and both manifests when the live row no longer allows playback, including an erased viewer, and it uses one 403 body. It also checks the segment path after that decision. #39 makes a knowledge delete the caller cannot perform the same 404 as an id that was never stored. This refactor consumes those results. It does not re-open the segment hole, the erased-viewer hole, or the delete 403.
- **Q: What is still a 400 before the access check after those two heads?** → A: The rendition playlist. On `e091703e`, `GET /api/play/:grant/:rendition/index.m3u8` tests `/^\d{3,4}p$/` and throws 400 `Invalid rendition` before `authorizeManifest`. The segment route on that head does not. Moving the rendition test to after the access decision is the bug-class fix. A rendition name that fails the pattern, when access still holds, stays 400.
- **Q: Does a malformed knowledge id change?** → A: No. `idParam` stays 404 `Not found` for a non-ULID. #39's delete test says an invalid id is a different 404 from an unknown ULID. That split stays.
- **Q: Rust or Go?** → A: No. Workers stay TypeScript. The plan records why.
- **Q: Which spec number?** → A: `011`. On main the numbered directories stop at `008`. Open PRs already use `009` (#20 `009-company-facts`, #41 `009-settings-delete-focus`) and `010` (#27 `010-k16-r2-hardening`, #30 `010-share-internal-audience`). `011` is the next number none of those heads use.

### Session 2026-11-20, Sentinel plan debate on `1366c20c`

Consensus AGREED at 0.80. These answers are the plan text. They do not change product behaviour in the slice-1 commit.

- **Q: When may erase run?** → A: From `active` and from `segment-revoked`. Privacy erase updates the viewer by email with no share-state predicate (`packages/db/src/repos/privacy.ts:337`). Retention anonymises viewers of screenings that have already ended (`packages/db/src/retention-store.ts:73`). Erase from `disabled` stays rejected: that route returns 409 for a staff address. Erase from `erased` stays rejected: both writers skip an address that is already the marker.
- **Q: What does a rejected input return?** → A: `forbidden` (403). The switch on action and lifecycle is exhaustive. An unknown action or an unknown lifecycle is `forbidden` as well. The 14 rejected-input cells are listed under the decision table and each one is named in the test.
- **Q: Does a tenant miss outrank a disabled caller?** → A: No. `disabled` and `erased` are decided in step 1, with authentication, before tenant scope. A stale session must not learn that a row exists by receiving 404 instead of 403.
- **Q: What is a published HLS prefix that does not match the grant?** → A: `not_found` (404), after the access steps allow. Main does this at `apps/api/src/routes/playback.ts:78`. #34 does it at `playback.ts:94` on `e091703e`. Slice 2 must not turn that 404 into the uniform 403. The admin-preview prefix check stays 403 (`denied()` at #34 `playback.ts:107-109`).
- **Q: Do unexpired grants work again after re-enable?** → A: Yes. Clearing `disabledAt` makes the staff subject `active`, so a grant that has not reached `exp` plays again: 5 minutes for the browser default (`PLAYBACK_GRANT_TTL_SECONDS` 300), and up to 4 hours for a native grant. Shares that disable revoked stay revoked. Restoring those shares would be its own explicit, audited action, and it would need its own HIGH debate. This refactor does not restore them.

## User Scenarios & Testing

### User Story 1 - Playback bytes ask one function (Priority: P1)

A manifest request and a segment request, staff or viewer, ask one function. The function sees the caller, the tenant binding in the grant, the subject lifecycle, the resource facts, and the action. It returns allow, 404, or 403. The three byte routes translate a 403 into the one body #34 already uses.

**Why this priority**: The defects are on this path. Two functions and three handlers decide it today, and they disagree.

**Independent Test**: The #34 file `apps/api/test/segment-revoke.test.ts` stays green without edits that weaken a 403. A new rendition case, written first, fails while the playlist still validates before the decision.

**Acceptance Scenarios**:

1. **Given** a grant that still verifies and a viewer whose email is `erased` or `erased:<id>`, **When** the segment, the master, or the rendition is requested, **Then** each response is 403 with body `{"error":{"code":"forbidden","message":"Invalid or expired playback grant"}}` and `Cache-Control: no-store`.
2. **Given** the same grant and a rendition name that fails `/^\d{3,4}p$/`, **When** the playlist is requested, **Then** the response is that same 403, not 400.
3. **Given** a grant whose live access still holds and a segment path that fails the shape, **When** the segment is requested, **Then** the response stays 400 `Invalid segment path`.
4. **Given** an admin preview of a non-deleted archived version, **When** the segment is requested, **Then** the bytes are served. A deleted video is 403 for that admin too.

### User Story 2 - Knowledge delete and read ask the same function (Priority: P1)

Delete, detail, list, and search pass the caller, the upload tenant, and the row the scoped query returned (or the miss). A miss is 404. The function does not receive a row the scoped query withheld.

**Why this priority**: #39 closed an existence leak by putting the caller in the query. A later pure function that loads the row first and then returns 404 would open it again.

**Independent Test**: `apps/api/test/knowledge-delete.test.ts` and the delete cases in `apps/api/test/knowledge-scope.test.ts` stay green on the #39 expectations: 404, same body, rows remain, no `knowledge.delete` audit row.

**Acceptance Scenarios**:

1. **Given** a knowledge holder who is not the owner and not an actual Admin, **When** they delete another owner's item, an item in another tenant, or a ULID that was never stored, **Then** the status, the body, and the headers match, the stored objects stay, and no `knowledge.delete` audit row is written.
2. **Given** the owner, or an actual Admin, and a row in the upload tenant, **When** they delete it, **Then** the objects go first, the rows go, and one `knowledge.delete` audit row is written.
3. **Given** a non-ULID in the delete path, **When** the route handles it, **Then** the response stays 404 `Not found` from `idParam`.

### User Story 3 - The lifecycle is a table the tests can walk (Priority: P2)

Active, disabled, segment-revoked, and erased are named. A property test walks the decision table. A transition the table does not list is rejected and logged, and the stored row stays as it was.

**Why this priority**: The four states are how the three defects differ. Erase is not disable, and a withdrawn segment is not a bad path.

**Independent Test**: `packages/core` unit tests call the pure function and the transition function with synthetic facts. They do not boot the Worker.

**Acceptance Scenarios**:

1. **Given** every row of the decision table, **When** the function is called with that row's inputs, **Then** the outcome is the one in the row.
2. **Given** an event the transition table does not list, **When** it is applied, **Then** the result is a rejection, the previous state is kept, and the caller logs `state.illegal` with the machine name, the from-state, the event, and the reason. The log carries no email and no grant.

### Edge Cases

- A grant at or past `exp`, or a bad signature, is 403 with the uniform body. `verifyGrant` already returns null for both (`packages/core/src/playback-grant.ts:89-100`).
- `disabledAt === null` is the active staff check (`playback.ts:54` on main). A stored `0` is disabled.
- `shareState` treats `expiresAt === now` as expired, and revoked wins over expired (`packages/core/src/shares.ts:16-22`).
- Email `erased` and email `erased:<id>` are erased. Email `erased@buyer.test` is neither equal to `erased` nor prefixed by `erased:`. #34's condition is that pair of tests.
- An empty domain lock allows. An invited recipient allows when the lock is non-empty (`domainLockAllows`, `packages/core/src/rooms.ts:119-128`).
- A missing segment object, when the decision is allow, stays 404. An unsatisfiable `Range` stays 416 with `no-store`. A successful segment keeps `Cache-Control: private, max-age=60`. A successful manifest keeps `private, no-store`.
- Staff `allowed_domains` removal, a rights status of `revoked`, and a problem room that is unavailable do not by themselves stop a segment. #34 recorded those limits. This spec does not add them.
- Re-enabling a staff user clears `disabledAt` and does not restore the shares `changeUser` revoked. The playback consequence is recorded above: an unexpired grant plays again. Share restore is out of this refactor.
- An oversized anonymous `POST /api/admin/knowledge/items` is still 400, because `knowledgeBodyLimit` runs before session (`apps/api/src/app.ts:51-53`, `app.ts:76-77`). The recommendation, not a change in this refactor, is 401: authenticate before that limit, which is the order FR-002 already states. The same recommendation applies to the global JSON limit that returns 413 before session (`app.ts:46-49`, `app.ts:74-80`). Neither middleware moves in slice 1 or slice 2.

## Requirements

### Functional Requirements

- **FR-001**: `decideAccess` is a pure function of `(caller, tenant, lifecycle, resource, action)` and returns `allow`, `not_found` (404), or `forbidden` (403). `invalid` (400) is returned only after those access steps allow. It throws nothing. It does not read the clock, the database, or the request. The action switch and the lifecycle switch are exhaustive. The default of each switch is `forbidden`.
- **FR-002**: The function evaluates in this order: authenticate, tenant scope, visibility or role, and only then input validation. Authenticate includes a missing credential, a grant that does not verify, and a caller whose lifecycle is `disabled` or `erased`. Those two lifecycles return `forbidden` before tenant scope runs. A failed earlier step returns immediately. Validation runs only after the access steps have produced `allow`. On that allow path, a published HLS prefix that does not match the grant returns `not_found` before a bad path shape returns 400.
- **FR-003**: On the three byte routes, every `forbidden` result uses status 403, body `{"error":{"code":"forbidden","message":"Invalid or expired playback grant"}}`, and no `details`. That includes a bad signature, an expired grant, a disabled user, an erased viewer, a removed viewer, a share that is not `active`, a domain lock, an archived video for a non-preview caller, and a deleted video.
- **FR-004**: Input validation on those routes returns 400 only after FR-003 would have allowed the request. The segment messages stay `Invalid segment path`. The rendition message stays `Invalid rendition`.
- **FR-005**: Knowledge delete of a row outside the caller's visibility, including another tenant and another owner, returns the same 404 as an unknown ULID: `{"error":{"code":"not_found","message":"Knowledge item not found"}}`. The route obtains that miss from a query that already includes the tenant and the caller predicate #39 adds. The function is not given the hidden row.
- **FR-006**: An actual Admin, or the owner, deleting a row in the upload tenant still deletes objects, then rows, then writes one `knowledge.delete` audit row. The audit metadata stays ids and the action name.
- **FR-007**: `idParam`'s 404 `Not found` for a non-ULID stays in front of the knowledge policy, as #39 left it. The policy is not asked to reclassify that path parameter.
- **FR-008**: Grant-issuance routes keep the statuses and messages in the inventory's issuance table (401, 403 with the existing text, 404 with the existing text, 410 for an ended screening). The byte-route body in FR-003 is not copied onto those routes.
- **FR-009**: The lifecycle transition function uses `rejectTransition` / `allowTransition` from `packages/core/src/state-machine.ts`. An event absent from the transition table is rejected. The caller logs. The function does not log.
- **FR-010**: No new table, column, dependency, cron, or service. No change to `PLAYBACK_SECRET`, grant TTL constants, or the knowledge body-size limit.
- **FR-011**: Tests use synthetic fixtures. They do not call production D1, production R2, or a live MCP server.

### Key Entities

- **Caller**: A verified playback grant's subject, or the signed-in staff user. An absent staff session never reaches the function; `requireUser` / `requireAdmin` already returned 401.
- **Tenant**: For knowledge, `source_items.tenant_id`, compared with `UPLOAD_TENANT_ID` (`local`). For playback, the grant's `videoId` and, for a viewer, `shareId`. A verified grant is not re-bound to a different video by the URL.
- **Lifecycle**: `active`, `disabled`, `segment-revoked`, or `erased`, derived by the pure function in the state machine below. `absent` is a guard, not a fifth state.
- **Resource**: The facts the loader is allowed to return: a published version, an admin-preview version, a grant context, or a knowledge row the scoped query returned. A miss is `null`.
- **Action**: `play.manifest`, `play.segment`, `play.issue.staff`, `play.issue.preview`, `play.issue.viewer`, `knowledge.read`, `knowledge.list`, `knowledge.search`, `knowledge.create`, `knowledge.delete`.

## Current and proposed flow

### Current flow

Handlers each keep a prefix of the checks. The segment route on main stops after the signature. The rendition route returns 400 before the live check. Knowledge delete loads the row and then decides.

```mermaid
flowchart TD
  subgraph bytes [Playback bytes on main]
    G[grantOf: signature and exp]
    R[rendition name matches 3-4 digits and p]
    S[segment name matches seg_NNNNN.ts]
    M[authorizeManifest]
    U[authorizeSubject or authorizeAdminPreview]
    B[read bytes]
    G --> M
    M --> U
    U --> B
    G --> R
    R -->|fail| V400[400 Invalid rendition]
    R -->|pass| M
    G --> S
    S -->|fail| P400[400 Invalid segment path]
    S -->|pass| B
  end
  subgraph know [Knowledge delete on main]
    A[requireAdmin section knowledge]
    I[idParam]
    F[findKnowledgeById scope null]
    K[knowledgeViewer]
    O{owner or actual Admin}
    A --> I
    I -->|bad ULID| N1[404 Not found]
    I --> F
    F -->|miss| N2[404 Knowledge item not found]
    F --> K
    K --> O
    O -->|no| D403[403 Admin access required]
    O -->|yes| DEL[delete objects then rows]
  end
```

### Proposed flow

One function. Loaders still fetch. The rendition name is validated only after allow. Knowledge delete still misses inside the query; the function sees the miss.

```mermaid
flowchart TD
  subgraph front [Authenticate outside the function]
    SES[staff session or grant signature]
    SEC[section or video.read_published]
  end
  SES -->|no staff session| E401[401]
  SES -->|bad or expired grant| POL
  SEC -->|no section| E403s[403 existing section text]
  SES --> POL
  SEC --> POL
  POL[decideAccess]
  POL -->|step 1 authenticate fails| D403[403]
  POL -->|step 2 tenant misses| D404[404]
  POL -->|step 3 visibility or role misses| D403b[403 or 404 per the table]
  POL -->|steps 1-3 allow| VAL[step 4 input validation]
  VAL -->|fail| E400[400]
  VAL -->|pass| DO[serve bytes or mutate]
  LOAD[loader: scoped query or grantContext] --> POL
```

Byte-route 403 from this diagram is the uniform grant body (FR-003). A `disabled` or `erased` caller takes the step-1 403 before a knowledge tenant miss can return 404. Knowledge 404 from a tenant or visibility miss, for an `active` or `segment-revoked` caller, is `Knowledge item not found` (FR-005). Issuance routes that return 410 stay on their current handlers (FR-008) and do not call this function. Slice 5 is dropped.

## Subject access lifecycle

Persisted writes are `users.disabled_at` and the viewer email marker. `segment-revoked` is derived at read from the live row, the same way `shareState` is derived. No new column.

Derivation, first match wins:

| Order | Condition | State |
| --- | --- | --- |
| 1 | Viewer email `=== 'erased'` or `startsWith('erased:')` | `erased` |
| 2 | Staff row with `disabledAt !== null` | `disabled` |
| 3 | No viewer row for the grant's viewer id, or `shareState !== 'active'`, or `domainLockAllows` is false, or the share no longer lists the video, or the video is not the published version and this caller is not an admin preview | `segment-revoked` |
| 4 | Otherwise | `active` |

A missing staff user on a `user:` grant is the `absent` guard: the byte routes return the uniform 403. It is not stored and it is not a state. A missing knowledge id is a 404 miss, not a lifecycle state.

Staff accounts do not enter `erased` through `POST /api/admin/privacy/erase` (`admin-privacy.ts:39-40` returns 409). Viewers do not have `disabledAt`. `disabled` is staff. `erased` is a viewer row.

### States

| State | Data carried | Meaning |
| --- | --- | --- |
| `active` | staff: `disabledAt === null`. viewer: a real email, live share, lock allows or invited, video still offered to them | The action table may allow |
| `disabled` | `disabledAt` set | Staff playback grant is refused. `changeUser` has deleted their sessions and revoked their live shares |
| `segment-revoked` | the failing live fact, not a new column | The next segment and both manifests are refused. The subject row may still exist |
| `erased` | email `erased` or `erased:<id>`, domain `erased` | The viewer row remains. Sessions for that row are gone. An outstanding grant is refused |

### Events

| Event | Source |
| --- | --- |
| `disable` | Staff `changeUser` with `disabled: true` (`packages/db/src/repos/admin-users.ts:108-121`) |
| `enable` | `changeUser` with `disabled: false` |
| `erase` | `POST /api/admin/privacy/erase`, or the retention anonymise update |
| `withdraw` | Share revoked or expired, domain lock excludes an uninvited address, share item removed, video archived or deleted for a caller who is not an admin preview, viewer row removed |
| `restore` | The withdraw guard becomes false: invite inserted, lock opened, item restored, video published again, share extended or no longer revoked |
| `signGrant` | A route mints a grant. It does not change the lifecycle |

### Transitions

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| `active` | `disable` | target is staff and `changeUser` does not return `last_admin` | `disabled` | set `disabledAt`, delete sessions, revoke that user's live shares |
| `disabled` | `enable` | `changeUser` applies `disabled: false` | `active` | `disabledAt` null. Revoked shares stay revoked |
| `active` | `erase` | address is a viewer, not a staff user | `erased` | marker email, domain `erased`, delete sessions, events, consents, questions, recipients |
| `segment-revoked` | `erase` | address is a viewer, not a staff user | `erased` | same write. Privacy erase has no share-state predicate (`privacy.ts:337`). Retention reaches this state because it only anonymises screenings that have ended (`retention-store.ts:73`) |
| `active` | `withdraw` | one of the derivation-3 facts is true | `segment-revoked` | no write on the subject. Derived at the next read |
| `segment-revoked` | `restore` | derivation order 1–3 are all false | `active` | no write. #34: an invite lets the same grant play |
| `segment-revoked` | `disable` | target is staff and not `last_admin` | `disabled` | same side effects as `disable` from `active` |
| `erased` | `disable`, `enable`, `erase`, `restore` | none of these exist for an erased viewer row | rejected | logged, row unchanged |
| `disabled` | `erase` | erase route returns 409 for a staff address | rejected | logged, row unchanged |
| `active`, `disabled`, `segment-revoked`, `erased` | any other event | absent from this table | rejected | logged, row unchanged |

`enable` does not emit `restore` for shares. A viewer whose screening was revoked by the disable batch stays `segment-revoked` until a separate share write clears `revoked_at`. This spec does not add that write.

A later verify with the original address inserts a new viewer row. `viewers` is unique on `(share_id, email)` (`packages/db/src/schema.ts:450`), and erase has replaced the email, so `ensureViewer`'s insert does not conflict with the erased row (`packages/db/src/repos/viewers.ts:77-89`). The new row is `active`. The erased row stays `erased`. The old grant's `sub` is the erased id.

```mermaid
stateDiagram-v2
  [*] --> active: staff created, or viewer verified
  active --> disabled: disable
  disabled --> active: enable
  active --> erased: erase
  active --> segmentRevoked: withdraw
  segmentRevoked --> erased: erase
  segmentRevoked --> active: restore
  segmentRevoked --> disabled: disable
```

### Decision table

`allow` means the access steps pass. The handler then validates input (FR-002) and does the work. `403g` means 403 with the uniform grant body (FR-003). `404k` means 404 `Knowledge item not found` (FR-005). `keep` means the issuance route's existing status when that route does not call this function. `forbidden` means the function, if called, returns 403.

Step 1 runs before this table's tenant and visibility columns. A `disabled` or `erased` caller is `forbidden` there, even when the tenant would have been `404k`. A knowledge tenant miss is `404k` for `active` and for `segment-revoked`. A playback tenant miss is `403g`.

After `allow`, a published version whose HLS prefix does not match the grant is `not_found` (main `playback.ts:78`, #34 `playback.ts:94`). That 404 is not the uniform 403. An admin-preview prefix mismatch stays `403g`.

| Action | active | disabled | segment-revoked | erased | Visibility miss |
| --- | --- | --- | --- | --- | --- |
| `play.manifest` | allow when published for this grant, or admin preview of a non-deleted version. Prefix mismatch on the published path is `not_found` | `403g` at step 1 | `403g` | `403g` at step 1 | `403g` |
| `play.segment` | same allow as manifest, then the prefix check, then the shape check | `403g` at step 1 | `403g` | `403g` at step 1 | `403g` |
| `play.issue.staff` | `keep`: 200 for a published video with a prefix | `forbidden` at step 1 if called. No session stays 401 in `requireUser`, which does not call this function | `keep`: 404 `Video not found` when unpublished | `forbidden` at step 1. Not a staff state | `keep`: 403 from `requirePublished` |
| `play.issue.preview` | `keep`: 200 for a non-deleted processed version when `user.role === 'admin'` | `forbidden` at step 1 if called. No session stays 401 | `keep`: archived non-deleted still issues for that admin; deleted is 404 `Not found` | `forbidden` at step 1 | `keep`: 403 from `requireAdmin` or `assertCan` |
| `play.issue.viewer` | `keep`: 200 when `viewerContext` and `playableItem` pass | `forbidden` at step 1 | `keep`: 410, 403 `access_limited`, or 404 `Video not available` | `forbidden` at step 1 if called. No session stays 401 in `viewerContext` | `keep` |
| `knowledge.read` | allow when the scoped read returns a row | `forbidden` at step 1 if called. No session stays 401 | `forbidden` | `forbidden` at step 1 | `404k` |
| `knowledge.list` | allow; the list is the scoped query's rows | `forbidden` at step 1 if called | `forbidden` | `forbidden` at step 1 | the list omits the row; the response stays 200 |
| `knowledge.search` | allow; then a bad filter is 400 | `forbidden` at step 1 if called | `forbidden` | `forbidden` at step 1 | the hit is omitted; a bad filter is still 400 for an in-section caller |
| `knowledge.create` | allow; file validation stays 400 for an in-section caller | `forbidden` at step 1 if called | `forbidden` | `forbidden` at step 1 | a hidden internal duplicate is not returned, so the caller may insert their own copy, as `findVisibleKnowledgeBySha` does today |
| `knowledge.delete` | allow when the scoped delete query returns a row | `forbidden` at step 1 if called | `forbidden` | `forbidden` at step 1 | `404k`, including a row the caller can read and does not own |

The 14 rejected-input cells, each `forbidden` and each named in the test, are:

1. `play.issue.staff` × `erased`
2. `play.issue.preview` × `erased`
3. `play.issue.viewer` × `disabled`
4. `play.issue.viewer` × `erased`
5. `knowledge.read` × `segment-revoked`
6. `knowledge.read` × `erased`
7. `knowledge.list` × `segment-revoked`
8. `knowledge.list` × `erased`
9. `knowledge.search` × `segment-revoked`
10. `knowledge.search` × `erased`
11. `knowledge.create` × `segment-revoked`
12. `knowledge.create` × `erased`
13. `knowledge.delete` × `segment-revoked`
14. `knowledge.delete` × `erased`

An action or a lifecycle outside this table is `forbidden`. That is the default arm of the switch.

`play.issue.*` rows exist so a caller of the function cannot treat issuance as a byte-route 403 except where step 1 already forbids `disabled` or `erased`. The handlers keep their current responses (FR-008). Slice 5 does not call this function. See the plan.

An actual Admin is `isActualAdmin`. Preview admin is `user.role === 'admin'`. Section admin is `hasSection`. The table uses the flag the inventory names for that action.

### Test plan for the table

No new test dependency. The table in this spec is encoded as data in `packages/core/src/access-policy.test.ts`. A loop asserts each row. That is the property test.

Red-first cases, each failing before the production change that makes it pass:

1. Slice 1 commits an always-allow stub of `decideAccess`, then this table test. The test fails because the stub returns `allow` for rows the table forbids. A missing module is not the red. The next commit replaces the stub and the same test passes.
2. Rendition playlist: synthetic viewer or staff grant, access withdrawn by erase, disable, or `revoked_at`, path `/api/play/{grant}/nope/index.m3u8`. Expect 403 and the uniform body. This fails on main and on `e091703e`, because both validate the rendition name first.
3. The same grant, access still holding, path `/api/play/{grant}/nope/index.m3u8`, stays 400. `library.test.ts` already allows 400 or 404 for a bad rendition on a live grant (`library.test.ts:1202-1205`). The new test pins 400 once the request has passed routing.

Boundary cases the spec names, asserted directly:

- `erased`, `erased:01ARZ3NDEKTSV4RRFFQ69G5FAV`, and `erased@buyer.test` (the third stays active when every other fact allows).
- `disabledAt` null and `disabledAt` 0.
- `expiresAt === now` is `segment-revoked`. `revokedAt` set and `expiresAt` in the future is `segment-revoked`.
- Empty domain lock with an erased email is still `erased` (derivation order 1).
- Delete: other tenant, other owner, unknown ULID, one response. Owner and actual Admin delete. A custom platform-admin role does not.
- Non-ULID delete stays `Not found`.
- Admin preview: archived allowed, deleted `403g` on the byte route.
- Absent viewer id on a viewer grant is `403g`, not `allow`.
- An event not in the transition table is rejected and the previous state is unchanged.

#34's `apps/api/test/segment-revoke.test.ts` and #39's `apps/api/test/knowledge-delete.test.ts` plus the updated `knowledge-scope.test.ts` deletes are the regression net. New tests do not duplicate those cases and do not change their expected statuses.

## Success Criteria

### Measurable Outcomes

- **SC-001**: For each #34 withdrawal (viewer removed, share expired, share revoked, video archived, video deleted, domain lock, disabled user, erased viewer), the segment and both manifests stay 403 with one body. The existing #34 test file passes unchanged in its expectations.
- **SC-002**: A withdrawn grant and an illegal rendition name are 403. A live grant and an illegal rendition name are 400.
- **SC-003**: The #39 delete file passes: one response for another tenant, another owner, and an unknown id; owner and actual Admin still delete.
- **SC-004**: The decision-table loop covers every row in the table above. A row that returns `allow` for `erased` or `disabled` on `play.segment` fails the test.
- **SC-005**: `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm test` pass. No deploy and no remote migration.

## Assumptions

- #34 and #39 merge before any production slice in [tasks.md](tasks.md). The slice starts from those heads, not from a reimplementation of either diff.
- `segment-revoked` is a derived read, not a stored status. Adding a column would be a migration, which FR-010 forbids.
- The uniform playback body and the knowledge 404 body stay different. Unifying them would change clients that #34 and #39 just fixed.
- Issuance, room, and sign-in keep their current status codes. The function is the playback-byte and knowledge-item decision.
- Synthetic names only. Fixtures that already use addresses such as the ones in the #34 and #39 tests stay the pattern.
