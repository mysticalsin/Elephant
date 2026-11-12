# Feature Specification: Consent gate inside the watch-event batch

**Feature Branch**: `cursor/vision-consent-withdrawal`

**Spec directory**: `specs/002-event-consent-batch`

**Created**: 2026-11-12

**Status**: Draft

**Input**: Sentinel finding F-RT-2. `POST /events` and `recordEvent` read the latest consent receipt, then insert the watch event in a later D1 batch. A withdrawal that commits in that gap is still stored. PR #7 re-reads the receipt (`packages/db/src/repos/viewers.ts`) and still does it before `db.batch`.

## Why this slice

A viewer who withdraws optional watch analytics must not have a later play, progress, or open stored. The latest `viewer_consents` row for `viewer-analytics-v1` is already the choice. This slice does not add a rule, a column, or a migration, and it does not delete events that were stored while analytics were allowed.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A withdrawal that lands before the insert is not stored (Priority: P1)

A verified viewer has allowed watch analytics, and one play from that period is already stored. They withdraw. An event write that already passed the earlier consent read must not add a `view_events` row, must not increase `view_stats`, and must not move `last_seen_at`. The earlier play stays.

**Why this priority**: The gap is the only way a withdrawn viewer's watching still lands after the receipt says no.

**Independent Test**: Allow, store one play, then call `recordEvent` on a database whose batch commits a withdrawal before the statements run. The play from the allowed period is the only event, and its stat is unchanged.

**Acceptance Scenarios**:

1. **Given** the latest current-policy receipt is allow, **When** `recordEvent` runs and no withdrawal commits first, **Then** the event, the stat upsert, and the last-seen update all proceed.
2. **Given** the latest current-policy receipt is allow at the read, **When** a withdrawal commits before the insert batch, **Then** the batch inserts no event, does not change `view_stats`, and does not move `last_seen_at`.
3. **Given** a play stored while allowed, **When** a later event is refused, **Then** that earlier play and its stat remain.
4. **Given** no current-policy receipt, or a receipt for an older policy, **When** `recordEvent` runs, **Then** nothing is stored.

## Requirements

- **FR-001**: The event insert, the stat upsert, and the last-seen update are one D1 batch. Each statement runs only when the latest `viewer_consents` row for the current policy is allow.
- **FR-002**: The predicate reuses `latestAnalyticsSql`. Allow is that value equal to 1. No new consent rule.
- **FR-003**: Past rows are not updated or deleted. Refusal of a new event is not erasure.

## Amendment 2026-11-12

Sentinel residuals R-7-3 and R-7-2 on head `6fb3c076`. No new consent rule and no schema change.

### User Story 2 - A withdrawal is not blocked by the allow limit (Priority: P1)

Allow posts share a budget of 30 per viewer per hour. Spending that budget must not stop a withdrawal. A post that sets analytics to deny does not consume the budget and is not refused by it. Allow posts stay limited. The body still has to name the current policy version. Posting the choice already on the latest receipt still adds no row.

**Why this priority**: A viewer who has hit the limit would otherwise be unable to withdraw, which is the right the limit must not take away.

**Independent Test**: Post allow 30 times, then post deny. The deny answers 200 and is stored. Another allow in the same hour is still refused.

**Acceptance Scenarios**:

1. **Given** 30 allow posts in the hour, **When** the viewer posts deny, **Then** the answer is 200 and a new receipt with analytics deny is stored.
2. **Given** that same hour, **When** the viewer posts allow again, **Then** the answer is 429 `rate_limited`.
3. **Given** the latest receipt is already the posted choice, **When** it is posted again, **Then** no new row is stored.

### User Story 3 - A stat upsert cannot omit the predicate (Priority: P1)

`viewStatUpsert` takes the consent predicate as an optional argument, and `upsertViewStat` calls it without one. The cleaner fix is to make that argument required. A test that only lists today's callers would miss the next one. A required `SQL` parameter is a compile error when it is left out. Tests of counter math pass `sql\`1\`` because they are not a consent decision. `recordEvent` passes the current-allow predicate.

**Why this priority**: An optional parameter is how a write skips the guard.

**Independent Test**: The arity of both functions is 4, and a call without the predicate does not typecheck.

**Acceptance Scenarios**:

1. **Given** a call to `viewStatUpsert` or `upsertViewStat`, **When** the predicate is omitted, **Then** the program does not typecheck.
2. **Given** `recordEvent`, **When** it upserts stats, **Then** the predicate is the latest current-policy receipt being allow.

- **FR-004**: A consent post with `analytics: false` does not consume `CONSENT_POSTS_PER_HOUR` and is not refused by it. A post with `analytics: true` still counts. The policy-version lock and the identical-choice dedupe stay.
- **FR-005**: `viewStatUpsert` and `upsertViewStat` require the predicate. There is no overload that omits it.
