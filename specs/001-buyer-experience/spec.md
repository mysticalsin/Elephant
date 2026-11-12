# Feature Specification: Problem room, calculator stub, and champion brief

**Feature Branch**: `cursor/vision-speckit-pilot`

**Spec directory**: `specs/001-buyer-experience`

**Created**: 2026-11-12

**Status**: Draft

**Backlog**: VISION-BUYER-EXPERIENCE-PLAN

**Input**: User description: "The next unbuilt buyer-experience slice after checking main. Private buyer questions are already shipped. Do not retro-spec them. No outreach and no real sends. Analytics need units, denominators, date ranges, freshness, and empty and error states. Unknown '6 6 6' stays unknown."

## Why this slice

On main `df6f62c4d2f4022021466712bd62c6822b45ab43` a verified buyer can already ask a private question on a screening link, staff can answer it, and the buyer confirms that it is resolved. The same tree already has story rights and freshness, an optional domain lock, versioned consent, watch analytics only after Allow, and copy-link sharing. The release that brought that tree to main lists F11, F12 and F17 as the fixes that shipped, and names F13 buyer questions as still open in the backlog. The question behaviour itself is in the tree, including the meeting brief. This spec does not describe that behaviour again.

The roadmap's thin sequence, after the rights gate that is already on main and before any send, is one problem template, one cleared proof, a buyer-editable calculator stub, and a champion-brief draft. That is the next unbuilt slice. Outlook, CRM, MCP and opportunity candidates stay later. This spec sends nothing.

The constitution's 90-day purge of buyer questions is a standing rule. It is not a user story here. A purge would change the question store that already shipped, and the backlog item for that policy was still "needs clarification" on 2026-11-11. This spec does not decide the purge mechanics and does not weaken the rule.

## Clarifications

### Session 2026-11-12

Clarify was run in this pilot. Answers that are already fixed by main are recorded under Assumptions. The five questions below can be answered only by the owner. No answer is invented. None of them has a Jarvis message id.

- Q: How long are a buyer's saved calculator entries and the champion-brief text kept, and what does a purge remove? → A: OPEN (owner). No answer invented. Message id: none.
- Q: Which problem template and which single proof asset, if any, may be recorded for a room that is not a synthetic test? → A: OPEN (owner). No answer invented. Message id: none.
- Q: Does counsel have to approve the template wording and the proof before a non-synthetic room can be released, and which customer domain, if any, is in the pilot? → A: OPEN (owner). No answer invented. Message id: none.
- Q: Is implementation of this buyer-experience slice authorized, or does the spec stay planning until a separate decision? → A: OPEN (owner). No answer invented. Message id: none.
- Q: What does "6 6 6" mean? → A: OPEN (owner). It stays unknown. No meaning is assigned. Message id: none.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A room opens only for an approved problem and a cleared proof (Priority: P1)

A staff member records one problem template and binds one proof whose sharing rights are cleared. A buyer who opens the screening link then sees that problem and that proof, including the caveats already recorded on the proof. If either record is missing, or the proof is not cleared, the buyer is told the room is not available and sees no problem, no proof and no form.

**Why this priority**: Without this gate the later calculator and brief would show a story Vision is not allowed to present as evidence.

**Independent Test**: With no approved template, the buyer sees an unavailable room. After a synthetic template is approved and a synthetic cleared proof is bound, the buyer sees that problem, that proof and its caveats, and does not see a second story.

**Acceptance Scenarios**:

1. **Given** no approved template and no bound proof, **When** a verified buyer opens the link, **Then** the room is unavailable and shows no problem, no proof and no form.
2. **Given** an approved synthetic template bound to a proof whose rights are cleared for a link, **When** a verified buyer opens the link, **Then** the buyer sees that problem statement, that proof and the caveats recorded on the proof.
3. **Given** a template bound to a proof that is illustrative, unreviewed, revoked, expired, stale, internal-only, or not permitted on a link, **When** staff try to bind it or a buyer opens the link, **Then** the bind or the room is refused and the proof is not shown as evidence.
4. **Given** a room that was available, **When** the proof's rights later no longer allow it, **Then** the buyer no longer sees it as evidence.

---

### User Story 2 - The buyer edits assumptions, and unknown stays unknown (Priority: P2)

The buyer saves a number for an assumption the template names, inside the range the template states. An assumption the buyer has not saved is shown as unknown. The room shows no computed result and no return figure. Another viewer of the same link does not see this buyer's numbers. Refusing optional watch analytics does not block the save, and the save does not record how the buyer watched.

**Why this priority**: The roadmap accepts a buyer edit of an assumption as the decision signal, and forbids an invented result.

**Independent Test**: Save one in-range value and see it on return. Submit a value outside the range and see the stored value unchanged. Leave an assumption blank and see unknown. Confirm no result number exists, including no use of "6 6 6".

**Acceptance Scenarios**:

1. **Given** an available room and an assumption with a stated range, **When** the buyer saves a value inside that range, **Then** the same value is shown when the buyer returns.
2. **Given** a saved value, **When** the buyer submits a value outside the range, **Then** the save is refused and the stored value is unchanged.
3. **Given** an assumption the buyer has not saved, **When** the buyer or staff view it, **Then** it is shown as unknown.
4. **Given** any mix of saved and unknown assumptions, **When** the room is shown, **Then** it shows no computed result, no return figure, and no number the buyer did not enter.
5. **Given** two verified buyers on the same link, **When** one saves an assumption, **Then** the other buyer does not see that value.
6. **Given** the buyer has refused or not yet chosen optional watch analytics, **When** the buyer saves an assumption, **Then** the save succeeds or is refused only for the reasons in this story, and no watch record is created.
7. **Given** no retention rule is recorded for calculator entries, **When** the buyer saves an assumption, **Then** the save is refused and nothing is stored.

---

### User Story 3 - A champion brief is drafted and released without a send (Priority: P3)

The buyer edits a draft brief of their own. The draft may quote only that buyer's saved assumptions, the unknowns that remain, the problem statement, and the caveats recorded on the proof. Staff on that screening can release that buyer's brief so the buyer sees it as released. Release does not send a message and does not write to another system. Another viewer does not see the draft or the released brief. When the proof may no longer be shown as evidence, the brief is not shown as evidence either.

**Why this priority**: The brief is the piece the buyer can take inside. It is useless if it invents a result or if releasing it sends mail.

**Independent Test**: Edit a draft, confirm another viewer cannot see it, release it, confirm nothing was sent, and confirm a second buyer's numbers are absent.

**Acceptance Scenarios**:

1. **Given** a buyer with saved and unknown assumptions, **When** the buyer opens their draft, **Then** the draft quotes the problem, the proof's recorded caveats, the saved values and the unknowns, and it contains no other number.
2. **Given** an unreleased draft, **When** another viewer of the same link opens the room, **Then** that viewer does not see the draft.
3. **Given** staff on the screening, **When** they release that buyer's brief, **Then** the buyer sees it as released, no message is sent, and no external record is written.
4. **Given** a released brief, **When** the proof's rights no longer allow it to be shown as evidence, **Then** the brief is not shown as evidence.
5. **Given** no retention rule is recorded for brief text, **When** the buyer edits the draft or staff release it, **Then** the action is refused and nothing is stored.

---

### Edge Cases

- A template with a missing name, a missing problem statement, or an assumption without a unit and a range cannot be approved.
- Binding a second proof to the same template is refused. This slice has one proof.
- Two saves of the same assumption by the same buyer: the later in-range save replaces the earlier one. Two buyers never share a row.
- A forwarded link does not identify the opener. The person is known only after they verify, which is the rule the screening already uses.
- A buyer who has not verified sees the same unavailable link treatment the screening already uses for someone who has not verified. This slice adds no landing copy.
- Optional watch analytics stay behind Allow. Essential access, watching and questions keep working after a refusal.
- "6 6 6" is not a range, a default, a score, a result or a piece of copy. It stays unknown.
- Existing screenings gain no template until staff approve one. Nothing is backfilled.
- This slice does not change who may ask, answer or confirm a private question, and it does not change how long those questions are kept.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST refuse to show a problem room until one template is approved and one proof is bound to it.
- **FR-002**: The system MUST bind only a proof whose sharing rights are cleared for a link. An illustrative, unreviewed, revoked, expired, stale, internal-only, or channel-excluded proof MUST be refused.
- **FR-003**: The system MUST show the caveats already recorded on the proof whenever that proof is shown.
- **FR-004**: A verified buyer MUST be able to save an assumption inside the range the approved template states.
- **FR-005**: The system MUST refuse an assumption outside that range and MUST leave the previous stored value unchanged.
- **FR-006**: The system MUST show an assumption the buyer has not saved as unknown, and MUST NOT show a computed result, a return figure, or any number the buyer did not enter.
- **FR-007**: The system MUST keep one buyer's saved assumptions and brief invisible to another viewer of the same link.
- **FR-008**: Watching and asking questions MUST keep working when the buyer has not allowed watch analytics, and a calculator save or a brief edit MUST NOT record a watch event.
- **FR-009**: The system MUST refuse to store a calculator entry, a calculator-open mark, or brief text when no retention rule for that record is recorded, and MUST store nothing in that case.
- **FR-010**: The buyer MUST be able to edit their own brief draft while it is unreleased. Staff on that screening MUST be able to release that buyer's brief. A release MUST NOT send a message and MUST NOT write an external system.
- **FR-011**: The system MUST hide an unreleased brief from every person except the buyer who owns it and the staff of that screening. A released brief is visible to that buyer and those staff, and not to another viewer.
- **FR-012**: The system MUST stop presenting the proof and the brief as evidence when the proof's rights no longer allow it.
- **FR-013**: Staff on the screening MUST be able to read the saved-assumption metric defined in SC-003, including its empty state and its error state.
- **FR-014**: The system MUST NOT change private-question asking, answering, buyer confirmation, the meeting brief, or question retention.
- **FR-015**: The token "6 6 6" MUST stay unknown. It is not a default, a score, a range, a result or a copy string.
- **FR-016**: A non-synthetic template or proof MUST NOT be recorded, and a non-synthetic brief MUST NOT be released, until the owner answers the open questions on content and on counsel. Synthetic tests are allowed.

### Key Entities *(include if feature involves data)*

- **Problem template**: The named problem, the statement the buyer sees, and the assumptions. Each assumption has a name, a unit and an inclusive range. A template is draft or approved. Only an approved template can be bound.
- **Proof binding**: The single proof attached to one approved template. The proof is an existing story. The binding is allowed only while that story's sharing rights are cleared for a link.
- **Assumption entry**: One buyer's saved value for one assumption on one link. Absent means unknown. Not shared with another buyer.
- **Calculator open**: The fact that a verified buyer opened the calculator on one link, and when. It stores no watch position. It exists so the metric denominator is real. It is not watch analytics.
- **Champion brief**: One buyer's draft or released text on one link. The text may quote only that buyer's entries, the remaining unknowns, the problem statement and the proof's recorded caveats.
- **Saved-assumption metric**: The staff reading defined in SC-003. It counts rooms, not people, and it is not a watch-analytics figure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A verified buyer can save one in-range assumption and see that same value on a later visit. A value outside the range is refused and the stored value is unchanged.
- **SC-002**: Every unsaved assumption is shown as unknown. Across the room and the brief, a reviewer can account for every number from a value the buyer saved or from a caveat already recorded on the proof. No other number appears. "6 6 6" does not appear.
- **SC-003**: Saved-assumption metric, for staff on the screening:
  - **Unit**: count of rooms in which at least one assumption was saved, and the rate of those rooms.
  - **Denominator**: rooms in which a verified buyer opened the calculator. The rate is the count divided by this denominator.
  - **Date range**: rolling 30 days and rolling 90 days, each reported on its own.
  - **Freshness**: a save is timed when it is stored. The report shows the as-of time. The rollup is daily.
  - **Grain**: the screening link. A forwarded link does not create a person.
  - **Empty**: a window with no opens shows "no rooms in this window" and shows no rate. A window with opens and no saves shows 0 and shows the denominator.
  - **Error**: a count that cannot be computed shows an error and shows no number. It does not show 0. If open marks are not stored, the count cannot be computed, so the state is error and not empty.
  - **Separate bucket**: rooms that never opened the calculator are counted apart from the rate, not folded in as zero.
  - This figure is the saved edit. It is not watch analytics. Watch analytics still wait for Allow.
- **SC-004**: Until a template is approved and a cleared proof is bound, the buyer sees an unavailable room and sees no problem, no form and no brief.
- **SC-005**: Releasing a brief sends no message and writes no external record. An unreleased brief is invisible to another viewer of the link.
- **SC-006**: A buyer who has refused optional watch analytics can still watch, ask a question, and, when a retention rule exists, save an assumption. The save creates no watch record.

## Assumptions

- "Cleared for a link" uses the sharing-rights decision the product already records. This spec does not add a second rights decision.
- Calculator entries are buyer-owned. One brief belongs to one buyer. Two buyers are not merged into one brief. This follows the roadmap line that calculator edits are buyer-owned. It is not an owner answer.
- Until a retention rule is recorded, FR-009 refuses the save. That is the fail-closed behaviour. It is not a guess at the number of days. The number of days, and whether a purge removes the text, the row, or both, stays OPEN (owner).
- Synthetic tests may approve a template and bind a cleared synthetic proof. A room that is not a test stays empty until the owner names the template and the proof. No client, no result and no permission is invented.
- Copy-link sharing already exists and is unchanged. Send, mailbox, CRM and MCP are out of scope. Nothing in this slice contacts a person who is not already on the link.
- Private questions, the meeting brief, domain lock, consent receipts and the rights gate stay as they are on main. They are dependencies, not deliverables.
- The saved-assumption metric lives with the screening, not on the watch-analytics report. Mixing the two would blur the Allow choice.
- Implementation of this slice is not started by this document. Whether Tony has authorized that implementation stays OPEN (owner). The backlog item was still planning-only on 2026-11-11. The verbatim decision in this pilot is "Spec Kit required for every change" and the go-ahead to pilot Spec Kit on an isolated branch.
- "6 6 6" has no meaning in main or in the buyer-experience planning pages. It stays unknown.
- No new framework and no new dependency. The written reason is in plan.md: the existing product already has the link, the rights decision, consent and staff roles.
