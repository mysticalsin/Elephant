# Data model: Problem room

Source: `specs/001-buyer-experience/spec.md`. This is the model a later writer implements. It is not a migration, and this pilot does not apply one.

Existing records this model references and does not redefine:

- Screening link (`shares`) and verified viewer (`viewers`).
- Story rights (`video_rights`) and `rightsVerdict` in `packages/core/src/rooms.ts`.
- Question thread (`share_questions`). Not modified.

## Problem template

| Field | Rule |
| --- | --- |
| Id | New identity. Not a story id. |
| Name | Required to approve. Staff-facing. |
| Problem statement | Required to approve. The words the buyer sees. No tagline beside it. |
| Assumptions | One or more. Each has a name, a unit, and an inclusive minimum and maximum. The minimum is less than or equal to the maximum. A missing unit or range blocks approval. |
| Status | `draft` or `approved`. Only `approved` can be bound. |
| Approved by / at | Staff actor and time, set when status becomes `approved`. |

One approved template is the pilot mechanism. The model does not forbid later templates, and this slice's UI approves and binds one.

## Proof binding

| Field | Rule |
| --- | --- |
| Template | The approved template. One binding per template. |
| Story | An existing story id. |
| Bound by / at | Staff actor and time. |

A bind is allowed only when `rightsVerdict` for that story, at that time, has no block and the status is `cleared`. Illustrative is not cleared. A later change that makes the verdict block means the room and the brief are no longer evidence (FR-012). The binding row can stay so staff can see why it stopped. It does not keep showing the proof as evidence.

## Assumption entry

| Field | Rule |
| --- | --- |
| Link | The screening. |
| Buyer | The verified viewer who saved it. |
| Assumption | One assumption on the bound template. |
| Value | A number inside the inclusive range. |
| Unit | Copied from the template at save time so a later template edit does not relabel a stored value silently. |
| Saved at | Time of the latest accepted save. |

Uniqueness: one row per link, buyer and assumption. A later in-range save replaces the value. No row means unknown. Two buyers do not share a row.

No result field. No score field. No column for "6 6 6".

Writes are refused, and no row is created, while calculator retention is OPEN (owner).

## Champion brief

| Field | Rule |
| --- | --- |
| Link | The screening. |
| Buyer | The verified viewer who owns the draft. |
| Status | `draft` or `released`. |
| Body | Text the buyer edited. It may quote only that buyer's saved values, the unknowns, the problem statement and the proof's recorded caveats. |
| Released by / at | Empty while `draft`. Staff actor and time when `released`. |

### States and events

Typed states: `draft`, `released`.

Typed events: `edit` (buyer, and only while `draft`), `release` (staff on that screening, and only from `draft`).

One pure transition. An unknown stored status loads as `draft`. A second release is refused. The buyer does not write the status. Staff release is the only writer of `released`.

There is no `unrelease` event in this slice. Rolling back a release is a product decision this spec does not add. Hiding the brief because rights no longer allow the proof (FR-012) is a read-time consequence of the rights verdict, not a second writer of the status.

Writes of the body are refused, and no row is created, while brief retention is OPEN (owner).

## Saved-assumption metric

Not a stored score. It is a reading over assumption entries and room opens.

- A room counts as saved when at least one assumption entry exists on that link in the window.
- The denominator is links where a verified buyer opened the calculator in the window.
- Windows: rolling 30 days, and rolling 90 days, reported separately.
- Opens with no save stay in the denominator and out of the numerator.
- Links that never opened are a separate count.
- A failed read is an error, not a zero.

An "opened the calculator" mark is an explicit open of that form by a verified buyer. It is not a watch event and it is not optional analytics. It stores the link and the time, not a watch position. It is still a stored record, so it waits on the same retention answer as assumption entries. Until then the form does not record the open, and the metric shows the error state rather than a pretend zero. Staff see the error because the count cannot be computed, which matches SC-003.

## What is not in the model

- A merged brief across buyers.
- A send, a recipient, or an external message id.
- A computed result or a return figure.
- A change to `share_questions` or to question retention.
