# Research: Consent and watch-history erasure

## Decision: Erase inside `recordConsent`, and only on a new denial

**Rationale**: The route already records every choice through `recordConsent`. Putting the erasure there means Allow, Deny, and a repeated choice share one gate: the identical-choice return. A new denial is the only path that erases. A repeated denial returns before any write, which matches FR-004. Allow never reaches the deletes, which matches FR-003.

**Alternatives considered**: A second function called by the route after `recordConsent`. Rejected: two calls can commit apart, and a later caller can record a denial and forget the erasure. The task also asks for one function and one rule. Reusing `privacy.erase` was rejected: that anonymises the person, deletes questions and choice records, and keeps aggregate totals. Rule B deletes this viewer's watch events and totals and leaves the person, the questions, and the choice records.

## Decision: One D1 batch, receipt statement first, then the two deletes

**Rationale**: D1 runs `db.batch` as one transaction, so other statements cannot land between the receipt and the deletes. The receipt is the first statement so the safe order is still there if the statements are ever run one after another: once the denial is the latest row, `latestAnalyticsSql = 1` is false and `recordEvent` cannot insert. The deletes then remove anything stored before the denial, including a play that committed first. The other order (delete, then a separate receipt insert) lets `recordEvent` insert in the gap and leaves that row behind, because nothing deletes again.

**Alternatives considered**: Delete first, then insert the receipt, as separate commits. Rejected: the in-flight play reappears. Delete only, and rely on the fast-path allow check inside `recordEvent`. Rejected: that check already happens before `db.batch`, which is the gap PR #7 closed with the predicate. The predicate stays; it is not a substitute for the erasure.

## Decision: Delete by `viewer_id` only

**Rationale**: `viewers` is unique on `(share_id, email)`. A viewer id is one person on one share. `view_events` and `view_stats` for that id are that viewer's watch history on that share. Other viewers have other ids, so their rows stay (FR-007). The same email on another share is another viewer id and is not selected.

**Alternatives considered**: Also filter by `share_id` after a lookup. It matches the same rows and adds a read before the batch. Not needed for correctness. Deleting every row for the email was rejected: that would cross screenings.

## Decision: Do not rewrite `viewers.last_seen_at`

**Rationale**: The access timestamp is a column on the viewer row, not a watch-history row (FR-010). The in-flight event's `last_seen_at` update is already guarded by `latestAnalyticsSql = 1`, so a play that loses the race does not move it. The denial does not move it either.

**Alternatives considered**: Set `last_seen_at` back to `first_verified_at` on denial. That rewrites the access record and was not part of rule B. Staff summaries already hide plays for a declined viewer while still showing when they were last here.

## Decision: Leave the shipped guards in place

**Rationale**: Dedupe is the early return in `recordConsent`. The allow budget exemption is the `if (body.analytics)` check before `enforceConsentLimit` in `POST /consent`. The event batch re-checks `latestAnalyticsSql`. `viewStatUpsert` and `upsertViewStat` already require `when`. None of these need a new shape for rule B. Touching them would risk the protections this slice is required to keep.

**Alternatives considered**: Fold the rate-limit exemption into `recordConsent`. Rejected: the limit is a route concern, the erasure is a storage concern, and moving it is a wider change than the rule needs.
