# Feature Specification: One access policy for playback and knowledge

**Feature Branch**: `refactor/access-policy-plan`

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
- Re-enabling a staff user clears `disabledAt` and does not restore the shares `changeUser` revoked. That open question stays open (`docs/state-machines.md` row 21). This spec does not answer it.
- An oversized anonymous `POST /api/admin/knowledge/items` is answered by the body-limit middleware before session (`apps/api/src/app.ts:74-80`). The status of that middleware is **OPEN (owner)** and is not changed here.

## Requirements

### Functional Requirements

- **FR-001**: `decideAccess` is a pure function of `(caller, tenant, lifecycle, resource, action)` and returns `allow`, `not_found` (404), or `forbidden` (403). It throws nothing. It does not read the clock, the database, or the request.
- **FR-002**: The function evaluates in this order: authenticate, tenant scope, visibility or role, and only then input validation. A failed earlier step returns immediately. Validation runs only after the three access steps have produced `allow`.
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

Byte-route 403 from this diagram is the uniform grant body (FR-003). Knowledge 404 from a tenant or visibility miss is `Knowledge item not found` (FR-005). Issuance routes that return 410 stay on their current handlers (FR-008) and call the function only for the lifecycle facts those handlers do not already answer.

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
  segmentRevoked --> active: restore
  segmentRevoked --> disabled: disable
```

### Decision table

`allow` means the access steps pass. The handler then validates input (FR-002) and does the work. `403g` means 403 with the uniform grant body (FR-003). `404k` means 404 `Knowledge item not found` (FR-005). `keep` means the issuance route's existing status, from the inventory, and the function must not replace it.

Tenant and visibility are steps 2 and 3. They apply before the lifecycle column is allowed to return `allow`. A knowledge tenant miss is `404k` for every lifecycle. A playback tenant miss (the loaded facts are for a different video than the grant) is `403g`.

| Action | active | disabled | segment-revoked | erased | Visibility miss |
| --- | --- | --- | --- | --- | --- |
| `play.manifest` | allow when published for this grant, or admin preview of a non-deleted version | `403g` | `403g` | `403g` | `403g` |
| `play.segment` | same allow as manifest, then shape check | `403g` | `403g` | `403g` | `403g` |
| `play.issue.staff` | `keep`: 200 for a published video with a prefix | `keep`: no session, so 401 from `requireUser` | `keep`: 404 `Video not found` when unpublished | not a staff state; rejected input | `keep`: 403 from `requirePublished` |
| `play.issue.preview` | `keep`: 200 for a non-deleted processed version when `user.role === 'admin'` | `keep`: session is gone, 401; a grant already issued is `403g` on the byte routes | `keep`: archived non-deleted still issues for that admin; deleted is 404 `Not found` | rejected input | `keep`: 403 from `requireAdmin` or `assertCan` |
| `play.issue.viewer` | `keep`: 200 when `viewerContext` and `playableItem` pass | rejected input | `keep`: 410, 403 `access_limited`, or 404 `Video not available` | `keep`: erase deletes the session (`privacy.ts:326`), so the next issue is 401 from `viewerContext`. The grant handler does not grow a new erase check. The outstanding grant is refused on the byte routes | `keep` |
| `knowledge.read` | allow when the scoped read returns a row | session is gone, so 401; if called, `forbidden` | rejected input | rejected input | `404k` |
| `knowledge.list` | allow; the list is the scoped query's rows | same as read | rejected input | rejected input | the list omits the row; the response stays 200 |
| `knowledge.search` | allow; then a bad filter is 400 | same as read | rejected input | rejected input | the hit is omitted; a bad filter is still 400 for an in-section caller |
| `knowledge.create` | allow; file validation stays 400 for an in-section caller | same as read | rejected input | rejected input | a hidden internal duplicate is not returned, so the caller may insert their own copy, as `findVisibleKnowledgeBySha` does today |
| `knowledge.delete` | allow when the scoped delete query returns a row | same as read | rejected input | rejected input | `404k`, including a row the caller can read and does not own |

`play.issue.*` rows exist so a caller of the function cannot treat issuance as a byte-route 403. The handlers keep their current responses (FR-008).

An actual Admin is `isActualAdmin`. Preview admin is `user.role === 'admin'`. Section admin is `hasSection`. The table uses the flag the inventory names for that action.

### Test plan for the table

No new test dependency. The table in this spec is encoded as data in `packages/core/src/access-policy.test.ts`. A loop asserts each row. That is the property test.

Red-first cases, each failing before the production change that makes it pass:

1. The module test fails on import until `decideAccess` and the transition function exist.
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
