# State machines in Vision

Last reviewed: 2026-11-11. The inventory commit is `3ae37c94c40dce60db76415e51d985eb1e71f877`. Low and Medium rows are fixed on this branch. High rows are not.

Standard: Implicit state machine standard v1 (2026-11-11). No new dependency. High rows are not changed in this pass: auth/OTP/session, consent and analytics gating, and anything that grants or refuses access (including the domain lock and the uniform-202 code-request answer) stay as they are until this inventory is reviewed.

Risk words: **High**, **Medium**, **Low**. A row is High when it decides who may sign in, who may watch, whether optional analytics are recorded, or whether a customer-named story may go out.

## Inventory

| # | Machine | Location | Status | Risk | Notes |
|---|---|---|---|---|---|
| 1 | OTP challenge | `packages/core/src/otp.ts:51`, `packages/core/src/otp.ts:80`, `packages/db/src/otp-store.ts:31` | LATER | High | Auth. Issue, verify, expiry and lockout. `attempts`, `expiresAt` and `consumedAt` are written by separate store calls. Verify increments the attempt before comparing the code (`otp.ts:91`). HTTP callers must keep collapsing `invalid` / `expired` / `locked` into one external error. |
| 2 | Staff session | `packages/core/src/sessions.ts:39`, `packages/core/src/sessions.ts:64` | LATER | High | Auth. Create, idle timeout (`SESSION_IDLE_MS`), absolute timeout (`expiresAt`), touch interval and revoke are ordered checks inside `resolveSession`, plus a delete on death. |
| 3 | Viewer session | `packages/db/src/repos/viewers.ts:120`, `apps/api/src/routes/public-share.ts:191` | LATER | High | Auth. The cookie holds several screenings; each session expires on its own. Resolving a hash to a share is what lets a viewer open the reel. |
| 4 | Viewer analytics consent | `packages/core/src/rooms.ts:145`, `apps/web/src/lib/viewer.ts:52`, `apps/web/src/routes/viewer/ScreeningRoom.tsx:199` | LATER | High | Consent and analytics gating. `analyticsAllowed` records optional watch events only when the current policy was allowed. No receipt, a refusal, or an older policy version fail closed. `analyticsOn` repeats the client half. The room returns before `sendViewerEvent` when this is off. |
| 5 | Cookie banner | `apps/web/src/components/viewer/PrivacyNotice.tsx:113` | NOT A MACHINE | Low | The notice states both cookies are strictly necessary and that there is no tracking cookie and no banner. There is no banner lifecycle. Optional watch analytics are row 4. |
| 6 | Domain lock and code-request answer | `packages/core/src/rooms.ts:119`, `apps/api/src/routes/public-share.ts:221` | LATER | High | Access control. `domainLockAllows` is a pure predicate (lock, address, invited). The request route still branches on that predicate, link liveness and `AUTH` provider, and every branch that answers does so with 202 and `VIEWER_CODE_REQUESTED`. Left unchanged, including uniform-202. |
| 7 | Rights record | `packages/core/src/rooms.ts:65`, `packages/db/src/schema.ts:401` | LATER | High | Access control. Stored `status` plus audience, channels, expiry, review-due and the rights gate (`off` / `enforce`, unknown stored values fail closed to `enforce`) decide whether a story may be put on a new link. |
| 8 | Screening link liveness | `packages/db/src/repos/shares.ts:162` | LATER | High | Access control. `revokedAt` and `expiresAt` combine into `active` / `expired` / `revoked`. Revoked wins over expired. This is derived, not a stored status column, and it gates open. |
| 9 | Video catalog | `packages/db/src/repos/admin-videos.ts:402`, `packages/db/src/repos/admin-videos.ts:517`, `packages/db/src/repos/admin-videos.ts:528`, `packages/db/src/repos/admin-videos.ts:602` | LATER | High | Publish, archive, unarchive and tombstone change what the library and a screening can open. Archive/unarchive are already a guarded pair. Publish also writes the version's `ready` inside the same batch (`admin-videos.ts:441`). Not moved. |
| 10 | Detection review | `packages/db/src/repos/detections.ts:55`, `packages/db/src/repos/detections.ts:40` | LATER | High | Confirm and dismiss are what clear the "no pending detection" rule for publish. A confirmed customer blocks Anonymised. That is the customer-identity gate, so it stays with the High review. |
| 11 | Playback grant refresh | `apps/web/src/components/player/grant-loader.ts:58` | LATER | High | The grant is the capability in `/api/play/{grant}/`. Refresh, 403-retry-once, native (no refresh) and expired backoff are a lifecycle. Not started: it authorises bytes. |
| 12 | Version processing | `packages/core/src/version-status.ts`, `packages/db/src/pipeline-store.ts`, `packages/db/src/repos/versions.ts` | FIXED | Medium | Processing writers ask the table before writing. `versions.markFailed` no longer fails a version that is not processing or failed. `markReady` no longer moves `ready` or `failed` to review. Publish's write of `ready` stays in row 9. |
| 13 | Media job poll (fake provider included) | `packages/core/src/media-poll.ts`, `packages/core/src/pipeline.ts`, `packages/cf/src/media/fake.ts` | FIXED | Medium | The poll is a table. Unknown restarts the container once. `MEDIA_PROVIDER=fake` may only report done, so it does not take the restart branch. |
| 14 | Multipart upload | `packages/core/src/upload-state.ts`, `apps/web/src/lib/multipart.ts`, `apps/web/src/lib/use-uploads.ts` | FIXED | Medium | One phase table. Pause is legal only while parts are sending, so a pause during setup does not abort and does not become an error. Resume is legal only from paused. Cancel is refused for `done` and `rejected`. The queue cap is the `slotFree` guard. |
| 15 | Player engine | `packages/core/src/player-engine-state.ts`, `apps/web/src/components/player/use-player-engine.ts` | FIXED | Medium | `phase` and `error` are one union. A manifest after a fatal error is rejected, so the overlay stays until retry. Grant issuance (row 11) is unchanged. |
| 16 | Watermark position | `packages/core/src/watermark-state.ts`, `apps/web/src/components/player/Watermark.tsx` | FIXED | Low | Six positions, one timer step. An index outside that list used to be replaced with position 0 at render. `jump` is now rejected and logged. No access decision. |
| 17 | Question thread | `packages/core/src/question-state.ts`, `packages/db/src/repos/rooms.ts` | FIXED | Medium | Answer and resolve go through the table before the SQL write. A resolved question is not answered again. Only the asking viewer resolves, and only from answered. Not an access-control gate. |
| 18 | Data-view phase | `packages/core/src/data-view.ts`, `apps/web/src/routes/admin/analytics.tsx` | FIXED | Medium | Analytics takes its page phase from the reducer. A zero window stays success (empty copy stays in the lists). A failure with no payload is error, including when a newly selected window fails. Other screens are not switched. Consent (row 4) is not this machine. |
| 19 | Playback watch-time tracker | `packages/core/src/playback-state.ts`, `apps/web/src/components/player/events.ts` | FIXED | Medium | `playing` while already playing stays playing and does not emit a second play. A negative position is rejected and logged. Whether an event is sent is still row 4, unchanged. |
| 20 | Video element snapshot | `apps/web/src/components/player/use-video-state.ts:18` | NOT A MACHINE | Low | `paused`, `ended` and `buffering` are read off the `<video>` element. `buffering` is derived (`!paused && !ended && readyState < 3`). The element is the source of truth; there is no second lifecycle to guard. |

## OTP challenge

- Purpose: one emailed code, from issue through verify, expiry or lockout.
- Code: not extracted (LATER). Today: `packages/core/src/otp.ts`, `packages/db/src/otp-store.ts`.
- Persisted: yes, `otp_challenges` (`attempts`, `expires_at`, `consumed_at`). No version column. Not remapped in this pass.

### States

| State | Data carried | Meaning |
|---|---|---|
| open | attempts, expiresAt | Newest code in the slot can still be tried |
| locked | attempts ≥ 5 | Further tries fail, including the right code |
| expired | expiresAt ≤ now | The code was issued but the window has passed |
| consumed | consumedAt | Verified, or replaced by a newer issue |
| absent | none | No open challenge; verify reports invalid |

### Events

| Event | Source (UI/IPC/timer/network) |
|---|---|
| issue | API `POST .../otp/request` (and the staff sign-in equivalent) |
| submit | API verify |
| clock | Expiry is checked at verify time, not by a sweeper in the reducer |

### Transitions

Not specified. High: do not change until this inventory is reviewed. Anything a future table omits must be rejected and logged. The external HTTP error for a failed verify stays one error.

### Platform / flag differences

`AUTH` provider `cloudflare-access` does not issue a Vision code (`public-share.ts:215`). That flag stays a guard on the route, which is also LATER.

## Staff session

- Purpose: a staff cookie from sign-in until idle timeout, absolute expiry, disable or sign-out.
- Code: not extracted (LATER). Today: `packages/core/src/sessions.ts`.
- Persisted: yes, `sessions` (`expires_at`, `last_seen_at`). No version column.

### States

| State | Data carried | Meaning |
|---|---|---|
| active | expiresAt, lastSeenAt, user | Cookie resolves to the user |
| idle | lastSeenAt older than 8h | Deleted on the next read |
| absolute | expiresAt reached | Deleted on the next read |
| revoked | row gone | Sign-out or an invalid read |

### Events

| Event | Source |
|---|---|
| create | Sign-in |
| read | Each authenticated request |
| revoke | Sign-out |

### Transitions

Not specified (High, LATER).

### Platform / flag differences

None in the session row itself. Cloudflare Access versus Vision OTP is row 1 / row 6.

## Viewer session

- Purpose: a per-screening session inside a multi-share cookie.
- Code: not extracted (LATER). Today: `packages/db/src/repos/viewers.ts`, `apps/api/src/routes/public-share.ts`.
- Persisted: yes, `viewer_sessions`. The cookie stores tokens; the database stores HMACs.

### States

| State | Data carried | Meaning |
|---|---|---|
| live | shareId, expiresAt | This screening's reel is available |
| expired | expiresAt ≤ now | Treated as no session |
| absent | no matching hash | 401, not a guess about why |

### Events

| Event | Source |
|---|---|
| open | Successful verify |
| read | Reel, events, questions |
| drop | Screening ended, or the cookie entry is not this share |

### Transitions

Not specified (High, LATER).

### Platform / flag differences

None beyond row 6's auth provider.

## Viewer analytics consent

- Purpose: optional watch analytics are recorded only after Allow for the current policy wording.
- Code: not extracted (LATER). Today: `analyticsAllowed` and `currentConsent` in `packages/core/src/rooms.ts`; `analyticsOn` in `apps/web/src/lib/viewer.ts`.
- Persisted: yes, append-only `viewer_consents`. Latest row for the current `CONSENT_POLICY_VERSION` is the choice. An older version counts as no choice. Not rewritten.

### States

| State | Data carried | Meaning |
|---|---|---|
| undecided | no current receipt | Do not record watch events |
| allowed | analytics true, current policy | Record |
| refused | analytics false, current policy | Do not record |

### Events

| Event | Source |
|---|---|
| allow | Viewer presses Allow |
| refuse | Viewer presses the refusal |
| policyBump | `CONSENT_POLICY_VERSION` changes; old receipts become undecided |

### Transitions

Not specified (High, LATER). Current fail-closed behaviour is the one to preserve: anything other than an explicit allow of the current policy does not record.

### Platform / flag differences

When consent is not required, the client helper `analyticsOn` is on. That rule is part of this High row and is not changed here.

## Cookie banner

- Purpose: none. There is no banner.
- Code: `apps/web/src/components/viewer/PrivacyNotice.tsx`.
- Persisted: no.

Not a machine. Two strictly necessary cookies, no tracking cookie, no accept/reject lifecycle.

### Platform / flag differences

None.

## Domain lock and code-request answer

- Purpose: decide whether a code is mailed, without telling the asker which branch they hit.
- Code: not extracted (LATER). Predicate: `domainLockAllows`. Route: `public-share.ts` `POST .../otp/request`.
- Persisted: `shares.domain_lock` (list of exact domains, or empty/null for no lock).

### States

The predicate is not a lifecycle. The route's delivery choice is: mail, or do not mail. Both answers that this route returns are HTTP 202 with the same message.

### Events

| Event | Source |
|---|---|
| requestCode | `POST .../otp/request` |

### Transitions

Not specified (High, LATER). Uniform 202 stays.

### Platform / flag differences

`cloudflare-access` does not serve this route (404). `MEDIA` is unrelated.

## Rights record

- Purpose: whether a story may be added to a new screening.
- Code: not extracted (LATER). Today: `rightsVerdict` in `packages/core/src/rooms.ts`.
- Persisted: yes, `video_rights.status` plus audience, channels, expiry, review-due. Missing row loads as `unreviewed`.

### States

| State | Data carried | Meaning |
|---|---|---|
| unreviewed | no row, or status unreviewed | Blocked only when the gate is `enforce` |
| cleared | audience, channels, dates | Shareable unless a fact blocks it |
| illustrative | same | Shareable, labelled as illustration |
| revoked | status | Blocked |

Blocks that are not statuses: `expired`, `stale`, `internal_only`, `channel_not_permitted`.

### Events

| Event | Source |
|---|---|
| record | Admin saves a rights decision |
| judge | A new screening is composed, at `now`, under the stored gate |

### Transitions

Not specified (High, LATER).

### Platform / flag differences

The rights gate is a setting, not an OS flag. Unknown stored gate values already fail closed to `enforce` (`rooms.ts:97`). That stays.

## Screening link liveness

- Purpose: whether an existing link still opens.
- Code: not extracted (LATER). Today: `statusCondition` in `packages/db/src/repos/shares.ts`.
- Persisted: `revoked_at`, `expires_at`. No status column. Not rewritten.

### States

| State | Data carried | Meaning |
|---|---|---|
| active | not revoked, and no expiry or expiry in the future | Opens |
| expired | not revoked, expiry ≤ now | Does not open |
| revoked | revokedAt set | Does not open, even if also expired |

### Events

| Event | Source |
|---|---|
| revoke | Staff revokes |
| extend | Staff changes expiry |
| clock | Read time passes `expiresAt` |

### Transitions

Not specified (High, LATER).

### Platform / flag differences

None.

## Video catalog

- Purpose: whether a video is in review, in the library, archived, or a tombstone.
- Code: not extracted (LATER). Today: `publish`, `archive`, `unarchive`, `tombstone` in `packages/db/src/repos/admin-videos.ts`.
- Persisted: `videos.status`.

### States

| State | Data carried | Meaning |
|---|---|---|
| processing | no published version yet | Not in the library |
| needs_review | pipeline handed it over | Not in the library |
| published | section, publishedVersionId | Library and new screenings |
| archived | archivedAt | Hidden, can return |
| deleted | tombstone title | Screening items say it is gone |

### Events

| Event | Source |
|---|---|
| pipelineReady | Version processing (row 12's sibling, row 11) may move `processing` or `needs_review` to `needs_review` |
| publish | Admin publish |
| archive | Admin |
| unarchive | Admin, only if a published version exists |
| delete | Admin, confirmed by title |

### Transitions

Not specified (High, LATER). The publish batch's assignment of version status `ready` is part of this row, not row 12's change.

### Platform / flag differences

None.

## Detection review

- Purpose: accept or reject a customer-name detection before publish.
- Code: not extracted (LATER). Today: `packages/db/src/repos/detections.ts`.
- Persisted: `detections.status` (`pending`, `confirmed`, `dismissed`).

### States

| State | Data carried | Meaning |
|---|---|---|
| pending | text, source, times | Blocks publish |
| confirmed | matched customer | Counts as a named customer |
| dismissed | note | Does not |

### Events

| Event | Source |
|---|---|
| confirmExisting | Admin links a customer |
| confirmNew | Admin creates a customer |
| dismiss | Admin |
| reopen | Where the current code allows it |

### Transitions

Not specified (High, LATER). The version must be `needs_review` or `ready` and must not be the published version (`detections.ts:40`). That guard stays.

### Platform / flag differences

None.

## Playback grant refresh

- Purpose: keep a short-lived playback grant current for HLS.
- Code: not extracted (LATER). Today: `GrantManager` in `apps/web/src/components/player/grant-loader.ts`.
- Persisted: no. The grant string is the capability.

### States

| State | Data carried | Meaning |
|---|---|---|
| idle | none | `start()` has not finished |
| current | grant, exp, lifetime | URLs are rewritten to this grant |
| refreshing | inflight | One refresh at a time |
| backingOff | expiredInARow | A grant that arrived already expired |
| destroyed | flag | Timers cleared |

### Events

| Event | Source |
|---|---|
| start | Player mounts |
| timer | Refresh lead (60s, or 25% of a short grant) |
| forbidden | Segment returned 403; one retry |
| visibility | Tab visible may refresh if due |
| destroy | Player unmounts |

### Transitions

Not specified (High, LATER).

### Platform / flag differences

`native: true` (browser HLS, no Media Source Extensions) requests a grant that outlives the video and does not refresh. That flag must stay a guard.

## Version processing

- Purpose: one uploaded version moves through processing into review or failure, and a failed version can be reprocessed.
- Code: `packages/core/src/version-status.ts`, tests: `packages/core/src/version-status.test.ts`. Writers: `decideVersion` in `packages/db/src/version-transition.ts`, used by the pipeline store, `versions.markFailed` and `beginReprocess`.
- Persisted: `video_versions.status`. A known status loads as itself. Anything else loads as `unrecognized`, rejects every processing event, and is not rewritten. `ready` is not entered here.

### States

| State | Data carried | Meaning |
|---|---|---|
| uploading | source not committed | Schema default; the pipeline refuses to start it (`pipeline.ts:111`) |
| processing | sourceKey, error cleared | Workflow running |
| needs_review | analysis saved | Handed to an admin. `markReady` is the name of this write |
| ready | published cut | Written only by publish (row 9). Processing writers must not enter or leave it in this fix |
| failed | error string | Can be reprocessed |

### Events

| Event | Source |
|---|---|
| startProcessing | Pipeline step `mark-processing`, or reprocess |
| handToReview | Pipeline step `ready` (`store.markReady`) |
| fail | `failPipeline`, or workflow start threw |
| reprocess | Admin reprocess |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| processing, failed | startProcessing | canStart | processing | clear error |
| failed | reprocess | canReprocess | processing | clear error and workflow id |
| processing, needs_review | handToReview | canHandToReview | needs_review | notify admins, and move a reviewable video to needs_review |
| processing, failed | fail | canFail | failed | store the message, notify admins |
| uploading, ready, unrecognized | any of the above | denied | rejected | logged, row unchanged |

Anything not in this table is illegal and is rejected and logged. Publish still assigns `ready` in its own batch (row 9).

### Platform / flag differences

`MEDIA_PROVIDER` affects row 13, not which version status is legal.

```mermaid
stateDiagram-v2
  [*] --> uploading: column default
  uploading --> processing: upload committed (insert, not a later update)
  processing --> processing: startProcessing
  failed --> processing: startProcessing or reprocess
  processing --> needs_review: handToReview
  needs_review --> needs_review: handToReview again
  processing --> failed: fail
  failed --> failed: fail again
  needs_review --> ready: publish (row 9, not this fix)
  ready --> ready: publish again (row 9, not this fix)
```

## Media job poll (fake provider included)

- Purpose: wait for the media container, restart it once if it disappears, and fail on a second loss, a container failure, or the 90 minute cap.
- Code: `packages/core/src/media-poll.ts`, tests: `packages/core/src/media-poll.test.ts`. `runPipeline` performs the `restart` effect by calling `media.start`. `FakeMediaJobs` is unchanged and still reports done.
- Persisted: no. Unknown stored values load as `failed`. A versioned polling, done or failed state round-trips.

### States

| State | Data carried | Meaning |
|---|---|---|
| polling | restarted, polls | Still waiting |
| done | none | Manifest may be read |
| failed | message | Pipeline error text, already the admin-facing string |

### Events

| Event | Source |
|---|---|
| observeRunning | Container status |
| observeDone | Container status, or fake |
| observeFailed | Container status, optional phase |
| observeUnknown | Container missing or unreachable |
| timeExpired | `polls * 20s >= 90min`, checked after the observation and before sleep |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| polling | observeRunning | container, or not used by fake | polling | none |
| polling | observeDone | either provider | done | none |
| polling | observeFailed | container | failed | none. Phase is appended only when it is a short token |
| polling, not restarted | observeUnknown | container, restartOnce | polling, restarted | restart (`media.start`) |
| polling, restarted | observeUnknown | container, restartOnce denied | failed, "lost twice" | none |
| polling | timeExpired | either provider | failed, "timed out" | none |
| polling | observeRunning, observeFailed, observeUnknown | fakeProvider denied | rejected | logged. Fake has no container to restart |
| done, failed | any | poll already finished | rejected | logged |

Anything not in this table is illegal and is rejected and logged. The admin-facing strings stay `Media processing failed`, `Media processing failed during ${phase}`, `Media processing was lost twice`, and `Media processing timed out`.

### Platform / flag differences

`MEDIA_PROVIDER=fake`: the only legal observation is `done`. `unknown` must not take the restart branch, because there is no container to restart. `MEDIA_PROVIDER=container`: `unknown` once restarts, the second fails.

```mermaid
stateDiagram-v2
  [*] --> polling
  polling --> polling: observeRunning
  polling --> done: observeDone
  polling --> failed: observeFailed
  polling --> polling: observeUnknown [not yet restarted, container provider]
  polling --> failed: observeUnknown [already restarted]
  polling --> failed: timeExpired
```

## Multipart upload

- Purpose: send a file in parts, pause, resume, retry and cancel.
- Code: `packages/core/src/upload-state.ts`, tests: `packages/core/src/upload-state.test.ts`. The class and the queue call that function; they do not assign a phase of their own.
- Persisted: the phase is not stored. A bare status string loads as that phase, and anything unrecognised loads as `idle` (nothing is sent and nothing is claimed done). The loader does not write it back. The resume record in `localStorage` is separate: new records are version 1, a record with no version and the same fields is the legacy shape and is used as-is, and any other version is not a resume and is not deleted by the loader. A record that 404s, 409s or 410s is still dropped; 401, 403, 408 and 429 keep it.

### States

| State | Data carried | Meaning |
|---|---|---|
| queued | file | Waiting for a free slot (at most two files) |
| rejected | reason | Type or size refused before any request |
| idle | file | `MultipartUpload` constructed, `start` not called |
| starting | resume record | Creating or finding the upload |
| uploading | parts done | Parts in flight |
| paused | parts done | In-flight parts abandoned; resume continues |
| completing | uploadId | Complete call |
| done | result | Server accepted the file |
| error | message | Retryable from the queue by queueing again |
| cancelled | none | Server abort requested |

### Events

| Event | Source |
|---|---|
| queue | File chosen |
| reject | Validation |
| start | Queue slot free |
| partsSending | `sendParts` |
| pause | User |
| resume | User |
| complete | All parts present |
| succeed | Complete returned a result |
| fail | Network or HTTP error |
| cancel | User |
| retry | User, from error |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| idle | queue | — | queued | none |
| idle | reject | — | rejected | none |
| idle, queued | start | slotFree | starting | none |
| starting, paused, completing | partsSending | — | uploading | none |
| uploading | partsSending | — | uploading | none |
| uploading | pause | canPause | paused | abort the in-flight parts |
| paused | resume | canResume | uploading | new abort controller, wake the waiter |
| uploading | complete | — | completing | none |
| completing | succeed | — | done | forget the resume record |
| starting, uploading, paused, completing | fail | — | error | none |
| idle, queued, starting, uploading, paused, completing, error | cancel | — | cancelled | abort, forget the resume record, delete on the server |
| cancelled | cancel | — | cancelled | none (no second delete) |
| error | retry | — | queued | none |

Anything not in this table is illegal and is rejected and logged. `pause` while `starting` is the case that used to abort setup and show an error; it is now refused and the upload continues. `done` and `rejected` are dismissed, not cancelled.

### Platform / flag differences

No OS difference. `slotFree` is false once two files are already starting, uploading, paused or completing. The queue does not dispatch `start` in that case. A direct `start` with `slotFree: false` is rejected.

```mermaid
stateDiagram-v2
  [*] --> queued: file accepted
  [*] --> rejected: file refused
  queued --> starting: slot free
  starting --> uploading: parts to send
  uploading --> paused: pause
  paused --> uploading: resume
  paused --> uploading: partsSending
  uploading --> completing: queue empty
  completing --> done: server accepted
  completing --> uploading: server listed missing parts
  starting --> error: fail
  uploading --> error: fail
  completing --> error: fail
  error --> queued: retry
  queued --> cancelled: cancel
  starting --> cancelled: cancel
  uploading --> cancelled: cancel
  paused --> cancelled: cancel
```

## Player engine

- Purpose: show loading, a playable stream, or a failure, for one grant-backed HLS source.
- Code: `packages/core/src/player-engine-state.ts`, tests: `packages/core/src/player-engine-state.test.ts`. The hook applies the result and keeps hls.js calls outside it.
- Persisted: no. Unknown stored values load as `loading` (not ready). A versioned loading, ready, or error state round-trips.

### States

| State | Data carried | Meaning |
|---|---|---|
| loading | levels, chosen, active | Grant or manifest not ready |
| ready | levels, chosen, active | Manifest parsed, or native metadata loaded |
| error | kind: network, grant, unavailable, media, unsupported | Overlay. `kind` exists only in this state |

### Events

| Event | Source |
|---|---|
| reset | Retry, or a new `sourceKey` |
| manifest | hls.js `MANIFEST_PARSED`, or native `loadedmetadata` |
| level | `LEVEL_SWITCHED` |
| choose | Viewer picks a rendition |
| fail | Fatal HLS error, grant failure, element error |
| unsupported | Neither hls.js nor native HLS |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| any | reset | none | loading | hook rebuilds the pipeline |
| loading, ready | manifest | manifestAfterFailure | ready | none in the reducer |
| any | level | none | same phase, new active level | none |
| any | choose | chooseInList (Auto, or an index in the list) | same phase, new choice | hook sets hls.js nextLevel |
| any | fail | none | error | hook stops loading |
| loading | unsupported | supportKnownUpFront | error unsupported | none |

`manifest` from `error` is rejected and logged. `unsupported` from `ready` or `error` is rejected and logged. Retry is `reset`.

### Platform / flag differences

Native HLS (no Media Source Extensions) is a guard on which element events count as `manifest` and `fail`. It does not add a state. Grant refresh policy for native playback is row 11 and is not changed.

```mermaid
stateDiagram-v2
  [*] --> loading
  loading --> ready: manifest
  loading --> error: fail
  loading --> error: unsupported
  ready --> error: fail
  ready --> loading: reset
  error --> loading: reset
  ready --> ready: level
  ready --> ready: choose
```

## Watermark position

- Purpose: move the viewer's email through six on-picture positions.
- Code: `packages/core/src/watermark-state.ts`, tests: `packages/core/src/watermark-state.test.ts`. The component only renders the position the machine returns.
- Persisted: no. A versioned `{ version: 1, at }` or a legacy bare index in `0..5` loads as that position. Anything else loads as position 0 and is not written back.

### States

| State | Data carried | Meaning |
|---|---|---|
| at | index 0..5 | `WATERMARK_POSITIONS[index]` |

### Events

| Event | Source |
|---|---|
| tick | 20s timer |
| jump | Not produced by the UI. Present so a seek to an arbitrary index is rejected rather than healed |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| at N | tick | advancesOne | at (N + 1) mod 6 | none |
| at N | jump | advancesOne denied | rejected | logged, position unchanged |

Anything not in this table is illegal and is rejected and logged.

### Platform / flag differences

None. The mark is not shown when the screening has watermarking off; that boolean is the caller's and is not a second state of this cycle.

```mermaid
stateDiagram-v2
  [*] --> at0
  at0 --> at1: tick
  at1 --> at2: tick
  at2 --> at3: tick
  at3 --> at4: tick
  at4 --> at5: tick
  at5 --> at0: tick
```

## Question thread

- Purpose: a buyer's question, the seller's answer, and the buyer's confirmation that it is resolved.
- Code: `packages/core/src/question-state.ts`, tests: `packages/core/src/question-state.test.ts`. Writers: `answerQuestion` and `resolveQuestion` in `packages/db/src/repos/rooms.ts`. The SQL predicates stay as the commit-time guard.
- Persisted: `share_questions.status`. A known status or a versioned state loads as itself. Anything else loads as `resolved` (no further answer or resolve) and is not rewritten.

### States

| State | Data carried | Meaning |
|---|---|---|
| open | body, no answer | Waiting for the seller |
| answered | answer, answeredAt | Waiting for the buyer to confirm |
| resolved | resolvedAt | Closed by the asking viewer |

### Events

| Event | Source |
|---|---|
| ask | Viewer posts |
| answer | Staff |
| resolve | Asking viewer |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| open | answer | replaceAnswer | answered | SQL writes the answer |
| answered | answer | replaceAnswer | answered | SQL replaces the answer |
| answered | resolve | askingViewer | resolved | SQL sets resolvedAt |
| resolved | answer | replaceAnswer denied | rejected | logged, no write |
| open, resolved | resolve | only from answered | rejected | logged, no write |
| answered | resolve | askingViewer denied | rejected | logged, no write |

Anything not in this table is illegal and is rejected and logged.

### Platform / flag differences

None.

```mermaid
stateDiagram-v2
  [*] --> open: ask
  open --> answered: answer
  answered --> answered: answer
  answered --> resolved: resolve [asking viewer]
```

## Data-view phase

- Purpose: one explicit phase for a data screen, so loading, error, empty and success cannot be combined.
- Code: `packages/core/src/data-view.ts`, tests: `packages/core/src/data-view.test.ts`. Consumer: `apps/web/src/routes/admin/analytics.tsx`. Other screens keep their current branches.
- Persisted: no. Unknown stored values load as `loading`. A known versioned phase round-trips and is not written back.

### States

| State | Data carried | Meaning |
|---|---|---|
| loading | none | No payload yet |
| error | message | The request failed and there is nothing to show |
| empty | none | The request succeeded and the view's collection is empty |
| success | none | The request succeeded and there is something to show |

### Events

| Event | Source |
|---|---|
| settleLoading | Query pending, no payload |
| settleError | Query failed, no payload |
| settleEmpty | Payload present, collection empty, no error |
| settleSuccess | Payload present, collection not empty, no error |
| settleStale | Payload present while a later request is in flight or has failed |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| any | settleLoading | none | loading | none |
| any | settleError | none | error (message from the event) | none |
| any | settleEmpty | none | empty | none |
| any | settleSuccess | none | success | none |
| success | settleStale | retainPayload | success | none |
| empty | settleStale | retainPayload | empty | none |

`settleStale` from `loading` or `error` is rejected and logged. Analytics uses `settleSuccess` for a loaded window even when every total is zero; the empty copy lives inside the lists. A zero window is not `error` and not a page-level `empty`. A selected window that fails with no payload is `settleError`, so the previous figures are not left up as if they were that window.

### Platform / flag differences

None.

```mermaid
stateDiagram-v2
  [*] --> loading
  loading --> loading: settleLoading
  loading --> error: settleError
  loading --> empty: settleEmpty
  loading --> success: settleSuccess
  error --> error: settleError
  error --> success: settleSuccess
  error --> empty: settleEmpty
  success --> success: settleSuccess
  success --> success: settleStale
  empty --> empty: settleEmpty
  empty --> empty: settleStale
  success --> empty: settleEmpty
  empty --> success: settleSuccess
```

## Playback watch-time tracker

- Purpose: turn play, pause, stall and ended into `play`, `progress` and `complete`, counting only time the frames were actually moving.
- Code: `packages/core/src/playback-state.ts`, tests: `packages/core/src/playback-state.test.ts`. `PlaybackTracker` runs the effects (emit, heartbeat timer) and does not decide to send them.
- Persisted: no. Unknown stored values load as `idle`, so a corrupt value does not count watch time. A well-formed versioned state round-trips.

### States

| State | Data carried | Meaning |
|---|---|---|
| idle | started false | No `play` sent for this view |
| playing | since, started | Wall clock is running |
| paused | started | Clock stopped; a later `playing` is the same view |
| ended | started false again | `complete` sent; the next `playing` is a new view |

### Events

| Event | Source |
|---|---|
| play | Frames actually moving |
| stop | Pause, stall, hidden tab, error |
| end | Media ended |
| flush | 10s heartbeat, or a hidden tab |
| destroy | Unmount |

### Transitions

| From | Event | Guard | To | Side effects |
|---|---|---|---|---|
| idle | play | nonNegativePosition | playing | emit play, start heartbeat |
| playing | play | nonNegativePosition | playing | none (not a second view) |
| paused (already started) | play | nonNegativePosition | playing | start heartbeat |
| ended | play | nonNegativePosition | playing | emit play, start heartbeat |
| playing | stop, destroy, flush | nonNegativePosition | paused, or playing for flush | progress for the capped delta, stop heartbeat except on flush |
| paused, idle, ended | stop, flush, destroy | — | same | none |
| playing | end | nonNegativePosition | ended | progress, stop heartbeat, complete |

`stop`, `flush` and `destroy` outside `playing` stay, with no effects. The media element emits pause, waiting, error and emptied before the first frame and again after a stop, so refusing them would warn on ordinary playback. `end` from any other state is rejected, so `complete` is sent once. A negative or non-finite position is rejected for `play`, `flush` and `end`. `stop` and `destroy` clamp it and still stop the clock. Sending the event remains the room's decision (row 4).

### Platform / flag differences

None inside the tracker. Native versus hls.js is row 15.

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> playing: play
  playing --> playing: play
  playing --> playing: flush
  playing --> paused: stop
  paused --> playing: play
  playing --> ended: end
  ended --> playing: play
```

## Video element snapshot

Not a machine. `useVideoState` copies the element on media events. Making a second reducer would fork the browser's own state.

### Platform / flag differences

None.

## Known gaps (inventory)

- High rows 1–4 and 6–11 are not implemented. No transition function, no writer change, no test that would lock in a new auth, consent, domain-lock or publish rule.
- Row 12 does not take over the publish batch's `ready` assignment (row 9).
- Row 14's phase is not stored. Dismiss removes a card from the list; it is not a transition. The server's part retry and the 401/403/408/429 resume-record rule are unchanged.
- Row 18's first consumer is the analytics page. Screens that treat "no payload" as an error (`video-edit.tsx:413`) are a different guard and stay on their current branch unless the commit switches them with that guard named.
- WebKit is not part of this inventory.
