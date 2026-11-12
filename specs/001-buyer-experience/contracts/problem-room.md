# Contract: Problem room

Behaviour a later writer has to meet. This file names the existing route modules the actions extend. It is not an implementation and it adds no route in this pilot.

Actors:

- **Staff**: a signed-in member who already has this screening. Anyone else is refused, as they are already refused the question queue.
- **Buyer**: a viewer with a verified session for this link. Anyone else sees the unavailable link the screening already returns.

No action in this contract sends a message, writes a mailbox, writes a CRM, or calls a model.

## Staff: template and binding

- Approving a template without a name, a problem statement, or an assumption that has a unit and an inclusive range is refused. Nothing is approved.
- Approving a complete synthetic template in a test succeeds.
- Recording a template or a proof that the test does not mark as synthetic is refused while spec Clarifications on content and counsel are OPEN (FR-016).
- Binding a second proof, or binding a proof `rightsVerdict` does not allow as cleared for a link, is refused. The previous binding is unchanged.
- Binding a cleared synthetic proof to the approved template succeeds.

## Buyer: room

- No approved template, or no allowed binding: the room is unavailable. No problem, no proof, no form, no brief.
- Allowed binding: the buyer sees the problem statement, the proof and the caveats recorded on that proof.
- If the verdict later blocks the proof: the proof and the brief are not shown as evidence.
- Another buyer's values and brief are absent.

## Buyer: assumption

- No retention rule configured: the save is refused and no entry is stored (FR-009).
- Value inside the range, rule present: the value is stored for this buyer and this assumption. A later in-range save replaces it.
- Value outside the range: refused, previous value unchanged.
- No saved value: the room shows unknown.
- The room and the brief show no number other than saved values and recorded caveats. "6 6 6" is not among them.
- The save does not create a watch event, whether or not the buyer allowed watch analytics.

## Buyer and staff: brief

- No retention rule configured: an edit or a release is refused and no brief is stored.
- The buyer may edit their draft while it is `draft`.
- Staff may release that draft once. A second release is refused.
- The buyer cannot set the status to `released`.
- Release does not add a row to the dev outbox and does not call an external system.
- Another viewer does not see the draft or the released brief.

## Staff: metric

Read on the screening, not on the watch-analytics report.

- Unit, denominator, rolling 30 days, rolling 90 days, as-of time, and daily rollup, as SC-003 defines.
- No opens in the window: "no rooms in this window", and no rate.
- Opens and no saves: 0, and the denominator.
- The count cannot be computed, including when no retention rule is configured so opens are not stored: an error, and no number. Not 0.
- Rooms that never opened are a separate count.

## Non-regression

Asking, answering and confirming a private question behaves as it does on main. Question rows are not added or deleted by these actions. Question retention is unchanged.
