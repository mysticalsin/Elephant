# Inventory: playback and knowledge access decisions

**Base**: `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` (`main`, merge of #33). Line numbers in the "On main" sections are from that tree.

**Designed around these unmerged heads**, both fetched with `git fetch origin` and both based on that same commit:

| PR | Branch | Head | What it changes |
| --- | --- | --- | --- |
| #34 | `cursor/vision-segment-revoke` | `e091703e645520bc4925c11f9df05a3f04f0b19f` | Segment and manifest re-check the live row. Erased viewers are refused. One 403 body. Path shape on the segment route runs after that check. |
| #39 | `fix/knowledge-delete-caller-scope` | `7d62e043be2e2de6e8b48ff0be166563006028cf` | Knowledge delete selects with tenant and caller visibility in the query. A hidden row and an unknown id are the same 404. |

This inventory is the playback and knowledge decision, plus the middleware those routes pass through. Other admin surfaces (bids, connections, taxonomy, uploads) are outside the refactor.

## Shared front door

Registered in `apps/api/src/app.ts` `createApp`. Order is registration order.

| Step | Where | What it decides | Status |
| --- | --- | --- | --- |
| 1 | `app.ts:71-73` | `securityHeaders`, `requestContext`, `csrf` | CSRF failure is that middleware's own response. Not re-specified here. |
| 2 | `app.ts:74-80` | Body size, before session and before `requireAdmin`. Knowledge `POST /api/admin/knowledge/items` uses `knowledgeBodyLimit` (`app.ts:51-53`, `app.ts:76-77`). Every other `/api/*` JSON route uses `jsonBodyLimit` (`app.ts:46-49`). | Oversized knowledge upload: 400 `validation` / `That file is too large`. Oversized JSON: 413 `payload_too_large`. |
| 3 | `app.ts:81-82` | `loadSession`, skipped when `isPlayPath` (`apps/api/src/paths.ts:22`) is true. | A play URL does not resolve a staff cookie. |
| 4 | `app.ts:84` | `requireAdmin` on `/api/admin/*`. | No user: 401 `unauthenticated` / `Sign in required`. User without the path's section: 403 `forbidden` / `Admin access required`. |
| 5 | Handler | Route body below. | As quoted. |

`requireAdmin` (`apps/api/src/middleware/auth.ts:31-37`) calls `sectionForAdminPath` (`auth.ts:23-28`). `/api/admin/knowledge` maps to section `knowledge` (`auth.ts:26`). Any other admin path except `/api/admin/access` maps to `platform.admin`. `hasSection` (`packages/core/src/access/roles.ts:105-109`) is that check.

`requireUser` (`auth.ts:6-8`) is 401 when `c.var.user` is missing. Library and staff grant routes attach it themselves.

`idParam` (`apps/api/src/validate.ts:44-48`) throws 404 `not_found` / `Not found` when the path parameter is not a 26-character ULID. `AppError` maps codes in `packages/core/src/errors.ts:13-24`: `validation` is 400, `forbidden` is 403, `not_found` is 404, `unauthenticated` is 401, `gone` is 410.

Play-route JSON errors do not set `Cache-Control` themselves. `securityHeaders` supplies `no-store` for an error that sets no cache policy. #34's comment at `playback.ts:36` on that head states this. This inventory does not re-measure the header middleware.

## Playback bytes, on main

All three routes are `playbackRoutes` in `apps/api/src/routes/playback.ts`. The grant is the credential. `grantOf` (`playback.ts:33-40`) calls `verifyGrant` (`packages/core/src/playback-grant.ts:89-100`): constant-time signature, then `now < exp`. Null becomes 403 `forbidden` / `Invalid or expired playback grant`.

| Route | Check order on main | Status |
| --- | --- | --- |
| `GET /api/play/:grant/master.m3u8` (`playback.ts:114-116`) | `grantOf`, then `authorizeManifest` (`playback.ts:71-78`), then read bytes. | Bad grant: 403, message `Invalid or expired playback grant`. Live refusal from `authorizeSubject` / `authorizeAdminPreview`: 403, message `Playback is no longer available` (`playback.ts:64`, `playback.ts:86`, `playback.ts:95`). Prefix mismatch: 404 `Not found` (`playback.ts:78`). Missing object: 404 (`playback.ts:106`). |
| `GET /api/play/:grant/:rendition/index.m3u8` (`playback.ts:127-131`) | `grantOf`, then `RENDITION` (`playback.ts:130`), then `authorizeManifest`. | Bad rendition name: 400 `validation` / `Invalid rendition`, before `authorizeManifest`. Then the same manifest statuses. |
| `GET /api/play/:grant/:rendition/:segment` (`playback.ts:139-146`) | `grantOf`, then `RENDITION` and `SEGMENT`, then the object. `authorizeManifest` is not called. | Bad shape: 400 `validation` / `Invalid segment path` (`playback.ts:145`). Missing object: 404 (`playback.ts:157`, `playback.ts:173`, `playback.ts:186`). Unsatisfiable `Range`: 416 (`playback.ts:161`). Success: 200 or 206, `Cache-Control: private, max-age=60` (`playback.ts:148-150`). |

`authorizeManifest` (`playback.ts:71-78`): `library.findPublished`. If that row is missing or the version id differs, `authorizeAdminPreview` and return. Otherwise `authorizeSubject`, then the HLS prefix must match `hlsBase` or the answer is 404.

`authorizeSubject` (`playback.ts:50-64`):

1. `user:{id}`: `users.findById`. Return when the row exists and `disabledAt === null` (`playback.ts:52-54`).
2. `viewer:{id}` with `shareId`: `viewers.grantContext` (`packages/db/src/repos/viewers.ts:235-249` returns `expiresAt` and `revokedAt` only). Return when the row exists and `shareState` (`packages/core/src/shares.ts:16-22`) is `active` (`playback.ts:56-62`).
3. Anything else, including a viewer grant with no `shareId`: 403 `Playback is no longer available` (`playback.ts:64`).

There is no read of `viewers.email` on this path. `privacy.ERASED` is `erased` (`packages/db/src/repos/privacy.ts:23`). Erase keeps the row and writes that marker (`privacy.ts:329-337`) and deletes that viewer's sessions (`privacy.ts:326`).

`authorizeAdminPreview` (`playback.ts:82-96`): `user` kind, row present, `disabledAt === null`, `user.role === 'admin'`. Then `adminVideos.findVersionWithVideo`: present, video status not `deleted`, video id matches the grant, HLS prefix matches. Failure is 403 `Playback is no longer available`.

`shareState` (`shares.ts:16-22`): `revokedAt !== null` is `revoked`; else `expiresAt !== null && now >= expiresAt` is `expired`; else `active`.

## Playback bytes, after #34 (`e091703e`)

Line numbers from `git show e091703e:apps/api/src/routes/playback.ts`.

| Route | Check order | Status |
| --- | --- | --- |
| Master (`playback.ts:128-130`) | `grantOf`, then `authorizeManifest`. | Every access refusal is `denied()` (`playback.ts:38`): 403 `forbidden` / `Invalid or expired playback grant`. Missing manifest object stays 404 (`playback.ts:120`). |
| Rendition playlist (`playback.ts:141-145`) | `grantOf`, then `RENDITION`, then `authorizeManifest`. | A bad rendition name is still 400 `Invalid rendition` before `authorizeManifest`. |
| Segment (`playback.ts:153-161`) | `grantOf`, then `authorizeManifest`, then `RENDITION` and `SEGMENT`. | A withdrawn grant is 403 for a bad path and for a real segment. A grant whose access still holds, with a bad path, stays 400 `Invalid segment path`. |

`authorizeSubject` on that head (`playback.ts:56-80`), in order: disabled or missing staff user → `denied()`; missing `grantContext` → `denied()`; `shareState !== 'active'` → `denied()`; email `=== privacy.ERASED` or `startsWith(privacy.ERASED + ':')` → `denied()`; `domainLockAllows` (`packages/core/src/rooms.ts:119-128`) false → `denied()`; else return. `grantContext` on that head also returns `domainLock`, `email`, and `invited`.

`authorizeAdminPreview` (`playback.ts:98-109`) uses the same `denied()`. An archived, non-deleted version still previews for `user.role === 'admin'`. `deleted` is refused.

#34 does not change grant issuance. Its spec (`specs/006-segment-revoke/spec.md` on that head) says a rights record of `revoked`, a problem room that is unavailable, and removal of a staff sign-in domain do not by themselves stop a segment.

## Who issues a grant, on main

#34 does not edit these handlers. The order below is the order an implementation must keep.

| Route | Where | Order | Status |
| --- | --- | --- | --- |
| `POST /api/videos/:id/playback-grant` | `apps/api/src/routes/library.ts:39-48` attaches `requireUser` then `requirePublished` (`library.ts:27-29`, `assertCan(..., 'video.read_published')`). Handler `library.ts:112-116`. | Session user, `idParam`, `library.findPublished` and an HLS prefix, then `parseOptionalJson` (`PlaybackGrantBody`). `signGrant` with `sub: user:{id}` and no `shareId` (`library.ts:122-129`). TTL is `playbackGrantTtlSeconds` or `nativeGrantTtlSeconds` (`packages/core/src/playback-grant.ts:109-113`: length plus `NATIVE_GRANT_SLACK_SECONDS` 1800, cap `NATIVE_GRANT_MAX_SECONDS` 14400). | No session: 401. No `video.read_published`: 403 `You do not have access to do that.` (`packages/core/src/authz.ts:99-100`). Bad id: 404 `Not found`. Unpublished or no prefix: 404 `Video not found` (`library.ts:115`). Bad body: 400. Success: 200, `Cache-Control: private, no-store`. |
| `POST /api/admin/versions/:versionId/playback-grant` | `apps/api/src/routes/admin-review.ts:132-135`, behind app-level `requireAdmin` and `versionOf` (`admin-review.ts:113-117`). | `requireAdminAction` → `assertCan(..., 'video.read_unpublished')` (`admin-review.ts:29-32`), `idParam`, version row, video status not `deleted`, then body parse, then `signGrant` with `sub: user:{id}` (`admin-review.ts:140-147`). | Anonymous 401, member 403 from `requireAdmin` before the handler. Deleted or unknown version: 404 `Not found` (`admin-review.ts:116`). No HLS prefix: 404 `This version has not been processed` (`admin-review.ts:134`). |
| `POST /api/public/s/:token/videos/:videoId/playback-grant` | `apps/api/src/routes/public-share.ts:473-477`. | `viewerContext` (`public-share.ts:103-109`): share `shareState === 'active'` or 410 `This screening has ended`; session or 401 `Verify your email to continue`; `mayOpen` (`public-share.ts:113-115`) or 403 `This screening is limited to invited people...` with `details.reason` `access_limited` (`rooms.ts:109`, `public-share.ts:119-124`). Then `idParam`, `playableItem` (`public-share.ts:446-456`), HLS prefix, then body, then `signGrant` with `viewer:{id}` and `shareId` (`public-share.ts:484-492`). `exp` is the minimum of the TTL and `session.expiresAt` (`public-share.ts:483`). | As above. Video missing, unpublished, or without duration: 404 `Video not available`. |

`viewerContext` does not read the erased marker. The room routes do, after `viewerContext`, and throw 403 `This screening is unavailable` (`public-share.ts:159-160`, `184-185`, `208-209`). The playback-grant handler does not. Erase deletes the session (`privacy.ts:326`), so a later grant request hits the 401 from a missing session.

`domainLockAllows` (`rooms.ts:119-128`): null or empty lock allows; an invited address allows; otherwise the address domain must be an exact list entry.

## Knowledge actions, on main

Routes in `apps/api/src/routes/admin-knowledge.ts`. All sit behind `requireAdmin` → section `knowledge`. `knowledgeViewer` (`admin-knowledge.ts:108-114`) sets `admin` from `access.isActualAdmin` (`packages/db/src/repos/access.ts:127-136`): seeded Admin role, or the bootstrap account, and `disabled_at IS NULL` (`access.ts:144`, `access.ts:148`). A custom role that holds `platform.admin` is not this flag. The comment at `admin-knowledge.ts:108` says so.

Tenant for uploads is `UPLOAD_TENANT_ID` `local` (`packages/core/src/knowledge/source.ts:27`).

`scopeSql` / `findKnowledgeById` (`packages/db/src/repos/knowledge.ts:27-29`, `knowledge.ts:66-85`): an actual admin, or a null scope, matches any row in the tenant. Anyone else matches `confidentiality <> 'internal'` or their own `owner_user_id`.

| Route | Order on main | Status |
| --- | --- | --- |
| `POST /api/admin/knowledge/items` (`admin-knowledge.ts:126-163`) | `currentUser`, read the multipart body (`readUpload` can throw 400, including `That file is too large` at `packages/cf/src/knowledge/upload.ts:194`), then `knowledgeViewer`, then `findVisibleKnowledgeBySha` (`knowledge.ts:50-63`). | Section gate first (401/403), unless the body-limit middleware already returned 400. Visible duplicate owned by the caller or by an actual admin: replace, 200. Visible duplicate owned by someone else: 200 and the existing item, no replace (`admin-knowledge.ts:172-201`). Hidden internal duplicate: not returned, so the caller inserts their own row. |
| `GET /api/admin/knowledge/items` (`admin-knowledge.ts:259-266`) | `currentUser`, `knowledgeViewer`, `listKnowledge` with the tenant and the scope (`knowledge.ts:88-104`). | 200. Rows outside the scope are absent from the list. |
| `GET /api/admin/knowledge/search` (`admin-knowledge.ts:269-289`) | `currentUser`, then query length, region length, `filterKind`, `filterLabel`, `filterYear` (`admin-knowledge.ts:66-69`, `116-119`), then `searchKnowledge` which applies `scopeSql` (`knowledge.ts:233-238`). | 400 `That query is too long` at `admin-knowledge.ts:273` before `knowledgeViewer`. Same for a bad kind, label, or year. An in-section caller still receives 400 for a bad filter. A member never reaches this handler (`knowledge-auth.test.ts` expects 403). |
| `GET /api/admin/knowledge/items/:id` (`admin-knowledge.ts:316-324`) | `currentUser`, `idParam`, `findKnowledgeById` with the tenant and `knowledgeViewer`. | Bad ULID: 404 `Not found` (`validate.ts:47`). In-tenant row the scope cannot see, other tenant, or unknown id: 404 `Knowledge item not found` (`admin-knowledge.ts:324`). |
| `DELETE /api/admin/knowledge/items/:id` (`admin-knowledge.ts:329-338`) | `currentUser`, `idParam`, `findKnowledgeById(db, UPLOAD_TENANT_ID, id, null)`, then `knowledgeViewer`, then owner-or-admin. | Bad ULID: 404 `Not found`. Unknown id: 404 `Knowledge item not found` (`admin-knowledge.ts:335`). Row in the tenant owned by someone else: 403 `forbidden` / `Admin access required` (`admin-knowledge.ts:337-338`). The null scope is why the row is found before the caller is checked. `deleteKnowledgeItem` (`knowledge.ts:302-311`) can return `'forbidden'` when a scope is passed; the route passes `null` (`admin-knowledge.ts:352`). |

`deleteKnowledgeItem` selects again by id and tenant with a null scope (`knowledge.ts:309`) and, when the route passed null, skips the owner check (`knowledge.ts:311`).

## Knowledge delete, after #39 (`7d62e043`)

`findDeletableKnowledgeItem` (`admin-knowledge.ts:122-139` on that head) selects `id`, `tenantId`, and `(scope.admin OR ownerUserId = caller)`. The delete handler (`admin-knowledge.ts:355-361`) is: `currentUser`, `idParam`, `knowledgeViewer`, that query, miss → 404 `Knowledge item not found`. It does not throw 403 for another owner. `deleteKnowledgeItem` is called without a scope argument, so the repo's `'forbidden'` branch is not used. `idParam` still runs before the query: a non-ULID stays 404 `Not found`. The new test says that case is a different 404 (`apps/api/test/knowledge-delete.test.ts` on that head: "Invalid ids are a different 404 and are not this case.").

`knowledge-scope.test.ts` on that head expects 404, where main expects 403, for a non-owner delete of an internal item, an external item, and a custom platform-admin role. The rows are not deleted.

List, detail, search, and create are unchanged by #39.

## Inconsistencies

Each quote is from the tree named beside it.

### 1. A 400 is returned before the live access check

On main, the segment route validates the path and returns 400 before any live check, and the live check is not on this route at all:

```144:146:apps/api/src/routes/playback.ts
    if (!RENDITION.test(rendition) || !SEGMENT.test(segment)) {
      throw new AppError('validation', 'Invalid segment path');
    }
```

`library.test.ts:1245-1254` names the result: a segment of an archived video is 200 while the grant is unexpired, and 403 only after `exp`. `library.test.ts:993-1005`: disabling the user makes the master 403 and leaves the segment 200.

#34 moves the segment check (`playback.ts:155-161` on `e091703e`): `authorizeManifest`, then the shape. Its red run (`specs/006-segment-revoke/malformed-path-red.txt` on that head) records `expected 400 to be 403` for a withdrawn grant and a malformed segment path. After that commit, a withdrawn grant is 403 for a bad segment path. A grant whose access still holds stays 400 for a bad path. That is the behaviour to keep.

The rendition playlist does not get that reorder. At `e091703e`, `playback.ts` lines 141–145 are still `grantOf`, then the rendition pattern, then `authorizeManifest`:

```ts
app.get('/api/play/:grant/:rendition/index.m3u8', async (c) => {
  const claims = await grantOf(c);
  const rendition = c.req.param('rendition');
  if (!RENDITION.test(rendition)) throw new AppError('validation', 'Invalid rendition');
  await authorizeManifest(claims);
```

On main the same order is `playback.ts:127-131`. A withdrawn grant and a rendition name that fails `/^\d{3,4}p$/` is 400 before `authorizeManifest`. This is the remaining case of the same class. #34's segment test does not cover it. The line numbers 141–145 belong to `e091703e`, not to this branch's `playback.ts`.

Search validates before `knowledgeViewer` (`admin-knowledge.ts:271-289`). The section gate has already run, so an anonymous caller is 401 and a member is 403 (`apps/api/test/knowledge-auth.test.ts:20-34`) for a normal query. The 400 is the in-section caller's bad filter. The status for that caller stays 400. The module's own order still evaluates visibility before validation, so a later edit cannot return the 400 from a caller the visibility step would refuse.

The knowledge body limit is registered before session (`app.ts:74-84`). This plan does not change that status. Whether an oversized anonymous upload should be 401 instead of 400 is **OPEN (owner)**. No test in this pass sent an oversized body.

### 2. An erased viewer keeps a grant that still verifies

Erase writes the marker and keeps the row:

```329:337:packages/db/src/repos/privacy.ts
    // (share, email) is unique, so a second erased person in the same screening gets a suffixed marker.
    db
      .update(viewers)
      .set({
        email: sql`CASE WHEN EXISTS (SELECT 1 FROM viewers o WHERE o.share_id = ${viewers.shareId} AND o.email = ${ERASED})
                        THEN ${ERASED} || ':' || ${viewers.id} ELSE ${ERASED} END`,
        domain: ERASED,
      })
      .where(eq(viewers.email, email)),
```

`authorizeSubject` on main returns on a live share without reading the email:

```56:62:apps/api/src/routes/playback.ts
    if (kind === 'viewer' && subjectId && claims.shareId) {
      const share = await viewers.grantContext(db, {
        shareId: claims.shareId,
        viewerId: subjectId,
        videoId: claims.videoId,
      });
      if (share && shareState(share, clock.now()) === 'active') return;
    }
```

The room routes refuse the same marker (`public-share.ts:159-160`). The byte routes do not. #34 adds the check (`playback.ts:73-76` on `e091703e`) and its red run (`specs/006-segment-revoke/erase-segment-red.txt`) records segment, master, and rendition all 200 after erase with no domain lock. After that commit they are 403 with the uniform body. Retention writes the same marker (`packages/db/src/retention-store.ts:81`, `UPDATE viewers SET email = 'erased:' || id`). Staff erase is refused earlier: `admin-privacy.ts:39-40` throws 409 `Staff accounts are managed in Users` when the address is a user.

### 3. Delete looks the row up before it checks the caller

```334:338:apps/api/src/routes/admin-knowledge.ts
    const existing = await knowledge.findKnowledgeById(deps.db, UPLOAD_TENANT_ID, id, null);
    if (!existing) throw new AppError('not_found', 'Knowledge item not found');
    const scope = await knowledgeViewer(deps, user);
    if (!scope.admin && existing.ownerUserId !== user.id) {
      throw new AppError('forbidden', 'Admin access required');
```

Detail passes the scope into the query (`admin-knowledge.ts:318-322`) and misses with 404 `Knowledge item not found`. Delete passes `null`, finds the row, and answers 403. The two handlers disagree about a row the caller does not own.

#39's query (`admin-knowledge.ts:132-136` on `7d62e043`) puts tenant and `admin OR owner` in the `WHERE`. The handler then has one miss: 404 `Knowledge item not found` (`admin-knowledge.ts:361`). `knowledge-scope.test.ts` on that head changes the three delete expectations from 403 to 404 and still asserts the row count. A later change that throws 403 `Admin access required` again undoes #39.

### 4. Two different 403 bodies on the same play routes

On main, `grantOf` says `Invalid or expired playback grant` (`playback.ts:39`) and `authorizeSubject` says `Playback is no longer available` (`playback.ts:64`). A caller can tell a bad signature from a disabled user. #34 replaces both with `denied()` (`playback.ts:38` on `e091703e`). The plan keeps that one body for every access refusal on the three byte routes. Grant-issuance routes keep the messages quoted in the issuance table. The room's `This screening is unavailable` stays on the room routes.

### 5. Two different admin predicates

Preview requires `user.role === 'admin'` (`playback.ts:85` on main, `playback.ts:101` on `e091703e`). Knowledge delete and read use `isActualAdmin` (`access.ts:127-136`), which is the seeded Admin role or the bootstrap account, with `disabled_at IS NULL`. `requireAdmin` uses a section (`auth.ts:23-28`). The constitution's access defaults say a new non-bootstrap user is a Manager and that there is no viewer role. The policy receives each boolean it needs. It does not treat `platform.admin`, `user.role === 'admin'`, and `isActualAdmin` as one flag.

### 6. `deleteKnowledgeItem` can still return `'forbidden'`

`knowledge.ts:308-311` returns `'forbidden'` when a scope is passed and the caller is not admin and not owner. The #39 route does not pass a scope. Mapping that return to HTTP 403 would undo #39. The policy's delete decision for a miss is 404. The `'forbidden'` return stays unused by the route.

## What this inventory does not claim

- No request was sent to a deployed Worker.
- The 3 ms figure in #34's pull request is that PR's local D1 median over 50 calls of `findPublished` plus `grantContext`. It is not re-measured here, and it is not a production latency.
- Line numbers on the two PR heads will move if those branches are rebased. The quotes are the behaviour.
