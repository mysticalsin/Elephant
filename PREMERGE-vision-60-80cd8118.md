# PREMERGE vision #60

Exact-head code and body review of https://github.com/mysticalsin/vision/pull/60. Draft stays draft. No merge.

Prior tip `3299905c5a6159576183a86c43914200f2ae5d7a` tree `d5994f5125b456f22f588ae38bbbee72a40b5a29` is VOID. Every CODE, BODY, and CONSENSUS record bound to that tip is void for this head. This review starts again at the tip below.

**SUBSTITUTE.** GitHub Actions run [45233097548](https://github.com/mysticalsin/vision/actions/runs/45233097548) on this tip completed as failure. Jobs 137897578427 (Typecheck, lint, test) and 137897578734 (Media service, Python 3.12) have no steps and `runner_id` 0. Both annotations are: "The job was not started because an Actions budget is preventing further use." The local substitute is `npm test` twice on the exact head. Both runs exited 0, identical counts, 0 skipped. Typecheck and lint were not re-run. `services/media` is untouched, so `uv run pytest` was not run. End-to-end browsers were not re-run.

Forge:

| | |
| --- | --- |
| a | Identity. The head is the named SHA, the base is #30, and the named tree matches. The prior tip is VOID. |
| b | The diff is the change the body describes. No secrets. `packages/core/src/rate-limit.ts` is the same blob as `main`. No migration. |
| c | Red first. Red `3a3c304` fails the new reel assertions. The fix makes them pass, and the full suite stays green. |
| d | Security. Buyer story rights are re-checked on the page, the manifest, and each segment. A HIGH access change stays PENDING until a Sentinel record says AGREED on this tip. |
| e | Merge-tree against the stack base and against `main` is this tree. #87 merges clean and already has this tree. #93 is not a gate. |
| f | The body matches this tree: counts, revert list, risk line, and the rights and reel claims. `Verified-by` in the body is still PENDING; this file is the verification. |

## Verdict

| | |
| --- | --- |
| CODE | PASS |
| BODY | PASS |
| CONSENSUS | PENDING on this tip. Prior AGREED on `3299905c` is VOID. |
| Merge | No. The pull request stays draft. |

## Identity

| | |
| --- | --- |
| Title | Re-check rights on an existing screening |
| Branch | `fix/screening-rights-reapply` |
| Base | `fix/lx1-share-internal-audience` `6a0d50ed4a08cb4970bf100f3ebad9f8d58a5882` (#30) |
| Head | `80cd811842c7099a725fdd1ee6438f2b5ee0c314` |
| Tree | `d7367382b611f133e2ec989d92cf12887600c54a` |
| Parent | `3a3c304700629f4dbb3b570dbe1f94bc33eb0a26` |
| Main | `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` (ancestor of this head) |
| State | Open draft. Not merged. `mergeable` true, `mergeable_state` unstable because the Actions run above failed before it started. |
| Body | sha256 `1f33d7d89332135b8adabfb219ee259866d2f9347e07e73fdda35cc5709fbfd9` of the text between the Cursor body markers |

Remote `refs/heads/fix/screening-rights-reapply` is this head. `git rev-parse HEAD^{tree}` on that commit is the named tree. The commit signature verifies.

Owner of this tip: the APP-FIT highs fix. The playlist listens for `visibilitychange` on the document. A story that leaves the reel falls through to a title that can still be played. The empty room is used only when none remain.

## Code

25 files, +1923 / −74, against the #30 base. No file under `services/media`. `packages/core/src/rate-limit.ts` blob `717d2608400a641b8e7fe05553020516717aa249` on this head and on `main`.

### Document visibility

`useScreeningReel` in `apps/web/src/lib/viewer.ts` registers `visibilitychange` on `document` and refetches when `document.visibilityState` is `visible`. A `visibilitychange` dispatched on `window` does not reach that listener. `staleTime` is 30 seconds. The reel does not poll.

### Playable story, empty room only when none remain

`resumeId` keeps the story on screen when that id is still available. Otherwise it takes the next story in the previous reel that is still available, then the first story that can be played. It returns null only when nothing can be played.

`ScreeningRoom` applies that when the reel array changes. The empty heading "These videos are no longer available" is the null case. A drop sets a polite live region and moves focus to the new heading, unless the viewer is in a field. The handoff tests cover the next title, a title skipped in the middle, the first title left when the last one leaves, a story that stays listed but cannot be played, and the empty room when every remaining story cannot be played.

### Rights on an existing link

`buyerShareStillOpen` is `rightsVerdict` with the stored gate. Revoked, expired (`expiresAt <= now`), stale (`reviewDueAt <= now`), internal, and a channel list that omits `link` are blocked on either gate. A future expiry stays open. A missing row, an unreviewed status, and a null audience on an unreviewed row are hidden when the gate is `enforce` and stay visible when it is `off`. A cleared story with a null audience stays visible on either gate. `resolveRightsGate` treats a missing setting as `off` and any other stored value as `enforce`.

The share page, the reel, the poster, the grant, watch events, and questions call that verdict at view time. A blocked story is omitted from the reel. The poster and the grant answer 404 with the same snapshot as a video the link does not contain. The share row is left in place, and clearing the block shows the same link. An unpublished story that still passes the verdict stays on the reel with `available: false`.

### Manifest and segment

`verifyGrant` checks the signature and `now < exp` before either route continues. A buyer manifest and a buyer segment both call `assertBuyerShareStillOpen`. The rights row is read on every call. The gate is cached in the route closure for `playbackGrantTtlSeconds`. A grant minted before a revoke is 404 on the next manifest and the next segment. A subject that does not start with `viewer:` returns before that check, so a signed-in member's Library grant is unchanged.

`authorizeSubject` still runs on the manifest. It does not run on the segment. A revoked share, a disabled staff member, or an archived video can still fetch segments until the grant expires. The default browser TTL is 300 seconds (`PLAYBACK_GRANT_TTL_SECONDS`, 30 to 3600 outside e2e). `nativeGrantTtlSeconds` is the video length plus 30 minutes, capped at 4 hours. Segment responses stay `Cache-Control: private, max-age=60`. The player constructs hls.js with the grant loader, `startPosition: -1`, and `capLevelToPlayerSize`, and leaves the buffer lengths on the library defaults (30s, 600s, 60MB). At 5 Mbps that horizon is 96 seconds.

### Room writes

`GET /room` returns the room and does not call `markOpen`. `POST /room/open` writes one open when the room is available, analytics are allowed, and `hasOpen` is false. The insert is `ON CONFLICT (share_id, viewer_id) DO NOTHING`. The buyer page posts that open once per token while the calculator is on screen, and a failed send is ignored. Saving an assumption still inserts the open in the same batch as the entry. A cross-origin `POST` is refused by the `/api` CSRF middleware before the route runs.

A brief of only spaces fails `trim().min(1)`. A released brief returns 409. Assumption id and unit use `ASSUMPTION_ID_MAX` (64) and `ASSUMPTION_UNIT_MAX` (32), the same limits as the template schema.

A room failure logs `query` when the message starts with `Failed query:`, otherwise the error class. The client receives `{ error: { code: 'internal' } }`. The room figure says "save of N calculator open", "no calculator opens in this window", and "Rooms whose calculator never opened".

## Red first

Red `3a3c304700629f4dbb3b570dbe1f94bc33eb0a26` changes `viewer-reel.test.tsx` and `reel-handoff.test.tsx` only. On that commit those two files fail 6 and pass 1.

The window event reloads the reel: the heading becomes "No story", where the test requires "Synthetic story" and a single fetch. Dropping the story on screen while "Second story" is still in the reel renders "These videos are no longer available".

On this head, those two files plus `viewer.test.ts` (the `resumeId` helper): 23 passed, exit 0.

## SUBSTITUTE

`npm test` on `80cd811842c7099a725fdd1ee6438f2b5ee0c314`, twice, sequential, identical, 0 skipped, exit 0. A first pair of runs failed the same 3 checks in `e2e/helpers/element-fullscreen.test.ts` because the WebKit executable was not installed. That file is not in this diff. After WebKit was installed, the two runs below are the substitute:

| Workspace | Files | Tests |
| --- | ---: | ---: |
| api | 48 | 951 |
| web | 64 | 423 |
| cf | 13 | 143 |
| core | 56 | 630 |
| db | 12 | 111 |
| root checks | 11 | 31 |
| total | 204 | 2289 |

The body states that total: 2289 passed, 0 failed, 0 skipped, both runs. These counts match.

## Forge

| | |
| --- | --- |
| a | Head, tree, and branch tip match. Base is #30 at `6a0d50ed`. Prior `3299905c` is VOID. |
| b | The diff is the rights re-check, the room-open split, the calculator wording, and the document visibility handoff. No secrets, no migration, no media-service edit, rate limiter unchanged. |
| c | Red showed the window reload and the empty room while a title remained. Green suite passes, including the 23 reel tests. |
| d | HIGH. Story rights have no grant window. Share revoke, a disabled member, and an archive still wait for the grant on a segment, as the body and the runbook say. **Sentinel CONSENSUS PENDING** on this tip. |
| e | `git merge-tree --write-tree` of the #30 base and of `main` `d9e049a9` both write `d7367382` with no conflicts. `main` is an ancestor, so a merge to `main` also lands #30. #87 `a5ae606583b8d6685904b604b488f59960c0021d` has this same tree. Its merge base with this head is the voided `3299905c`, and the merge-tree is `d7367382` with no conflicts. #93 is not a gate. |
| f | Summary, risk HIGH, known limits, the 11 revert lines, and the checklist are present. The 11 lines are the feature commits, newest first. Merge `3299905c` is the base update and is omitted, which matches the commit list in the body. Counts match. The branch checkbox names `fix/screening-rights-reapply` and says the base is #30, not `main`. Typecheck and lint stay unchecked, which matches this review. The media box stays open, which matches the diff. There is no Screenshots section. The reel change is covered by the tests above. `Verified-by` remains PENDING in the body. |

## Merge

No merge. #60 stays draft. CODE PASS and BODY PASS do not supply Sentinel AGREED, Inspector APP-FIT, or Tony's go. A record bound to `3299905c` does not carry onto this tip.
