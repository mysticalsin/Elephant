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
