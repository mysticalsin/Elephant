# Feature Specification: Problem room, calculator stub, and champion brief

**Feature Branch**: `cursor/vision-speckit-pilot`

**Spec directory**: `specs/001-buyer-experience`

**Created**: 2026-11-12

**Status**: Draft

**Backlog**: VISION-BUYER-EXPERIENCE-PLAN

**Input**: User description: "The next unbuilt buyer-experience slice after checking main. Private buyer questions are already shipped. Do not retro-spec them. No outreach and no real sends. Analytics need units, denominators, date ranges, freshness, and empty and error states. Unknown '6 6 6' stays unknown."

## Why this slice

On main `df6f62c4d2f4022021466712bd62c6822b45ab43` a verified buyer can already ask a private question on a screening link, staff can answer it, and the buyer confirms that it is resolved. The same tree already has story rights and freshness, an optional domain lock, versioned consent, watch analytics only after Allow, and copy-link sharing. This spec does not describe that asking, answering, or confirming again.

The roadmap's next unbuilt step that does not send mail is one problem template, one cleared proof, a buyer-editable calculator stub, and a champion-brief draft. Rooms in this slice are synthetic tests only. Outlook, CRM, MCP, and opportunity candidates stay later. This spec sends nothing.

Buyer questions, calculator entries, and champion-brief text are kept 90 days and then deleted fully by one scheduled purge. That purge is part of this slice.

## Clarifications

### Session 2026-11-12

The five questions from the first pass are resolved by Tony's own words, relayed by Jarvis at 10:51 BRT on Nov 12 2026, card t892s3372. Each answer below is verbatim. A standing answer, given earlier and not on that card, is recorded with it because it fixes the same purge.

- Q: How long are a buyer's saved calculator entries and the champion-brief text kept, and what does a purge remove? → A: RESOLVED. "Keep buyer calculator entries and champion-brief text 90 days, then delete them fully" Card t892s3372.
- Q: Which problem template and which single proof asset, if any, may be recorded for a room that is not a synthetic test? → A: RESOLVED. "Only synthetic test rooms for now; no real template or proof asset yet" Card t892s3372.
- Q: Does counsel have to approve the template wording and the proof before a non-synthetic room can be released, and which customer domain, if any, is in the pilot? → A: RESOLVED. "No legal sign-off needed, as I said before" Card t892s3372.
- Q: Is implementation of this buyer-experience slice authorized, or does the spec stay planning until a separate decision? → A: RESOLVED. "Yes, implement the buyer-experience slice on an isolated branch, not merged" Card t892s3372.
- Q: What does "6 6 6" mean? → A: RESOLVED. "\"6 6 6\" is a typo, ignore it" Card t892s3372.
- Q: How long are buyer questions kept? → A: RESOLVED. Standing answer, verbatim: "Keep buyer questions for 90 days". That means 90-day retention, then a scheduled purge, documented in the privacy notes. No card id was given for this standing answer.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A room opens only for an approved problem and a cleared proof (Priority: P1)

A staff member records one synthetic problem template and binds one synthetic proof whose sharing rights are cleared. A buyer who opens the screening link then sees that problem and that proof, including the caveats already recorded on the proof. If either record is missing, or the proof is not cleared, the buyer is told the room is not available and sees no problem, no proof and no form. A template or proof that is not a synthetic test is refused. There is no counsel step.

**Why this priority**: Without this gate the later calculator and brief would show a story Vision is not allowed to present as evidence.

**Independent Test**: With no approved template, the buyer sees an unavailable room. After a synthetic template is approved and a synthetic cleared proof is bound, the buyer sees that problem, that proof and its caveats. A non-synthetic template is refused with no legal-review step.

**Acceptance Scenarios**:

1. **Given** no approved template and no bound proof, **When** a verified buyer opens the link, **Then** the room is unavailable and shows no problem, no proof and no form.
2. **Given** an approved synthetic template bound to a synthetic proof whose rights are cleared for a link, **When** a verified buyer opens the link, **Then** the buyer sees that problem statement, that proof and the caveats recorded on the proof.
3. **Given** a template bound to a proof that is illustrative, unreviewed, revoked, expired, stale, internal-only, or not permitted on a link, **When** staff try to bind it or a buyer opens the link, **Then** the bind or the room is refused and the proof is not shown as evidence.
4. **Given** a room that was available, **When** the proof's rights later no longer allow it, **Then** the buyer no longer sees it as evidence.
5. **Given** a template or a proof that is not marked as a synthetic test, **When** staff try to record it, **Then** it is refused, and no counsel approval is asked for or required.

---

### User Story 2 - The buyer edits assumptions, and unknown stays unknown (Priority: P2)

The buyer saves a number for an assumption the template names, inside the range the template states. An assumption the buyer has not saved is shown as unknown. The room shows no computed result and no return figure. Another viewer of the same link does not see this buyer's numbers. Refusing optional watch analytics does not block the save, and the save does not record how the buyer watched.

**Why this priority**: The roadmap accepts a buyer edit of an assumption as the decision signal, and forbids an invented result.

**Independent Test**: Save one in-range value and see it on return. Submit a value outside the range and see the stored value unchanged. Leave an assumption blank and see unknown. Confirm the room shows no result number.

**Acceptance Scenarios**:

1. **Given** an available room and an assumption with a stated range, **When** the buyer saves a value inside that range, **Then** the same value is shown when the buyer returns.
2. **Given** a saved value, **When** the buyer submits a value outside the range, **Then** the save is refused and the stored value is unchanged.
3. **Given** an assumption the buyer has not saved, **When** the buyer or staff view it, **Then** it is shown as unknown.
4. **Given** any mix of saved and unknown assumptions, **When** the room is shown, **Then** it shows no computed result, no return figure, and no number the buyer did not enter.
5. **Given** two verified buyers on the same link, **When** one saves an assumption, **Then** the other buyer does not see that value.
6. **Given** the buyer has refused or not yet chosen optional watch analytics, **When** the buyer saves an assumption, **Then** the save succeeds and no watch record is created.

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

---

### User Story 4 - One 90-day purge deletes questions, calculator records, and brief text (Priority: P1)

Buyer questions, saved calculator entries, calculator-open marks, and champion-brief text are kept for 90 days from the moment each row was first stored, then deleted fully. One scheduled purge does this. It has three concerns inside it: questions, calculator records, and brief text. It is not three separate deletes arranged ad hoc, and it is not a new clock. Replacing a value or editing a brief does not move the clock. An erasure request for a person deletes that person's rows immediately and does not wait for day 90. The audit trail records that the purge or the erasure happened, and it does not hold the content.

**Why this priority**: Tony required the 90-day full delete for calculator entries, brief text, and buyer questions. Storing those words without the purge would break that decision.

**Independent Test**: Age one question, one calculator entry, one open mark, and one brief past 90 days and run the existing daily job. All four are gone, including the brief text. A younger row of each kind remains. An erasure before day 90 removes that person's rows at once. Neither the job log nor the audit entry contains a question body, an answer, a saved value, or brief text.

**Acceptance Scenarios**:

1. **Given** a buyer question, a calculator entry, a calculator-open mark, and a champion brief, each first stored 90 days and one millisecond ago, **When** the daily purge runs, **Then** each row is gone, the brief text is gone, and no object-store object and no cache entry for them remains.
2. **Given** the same four records first stored 90 days minus one millisecond ago, **When** the daily purge runs, **Then** each row and the brief text remain.
3. **Given** a buyer replaces a saved value or edits brief text on day 89, **When** the original stored time is already 90 days ago, **Then** the row is still due and the new text is deleted with it.
4. **Given** an erasure request for that buyer before day 90, **When** erasure runs, **Then** that buyer's question rows, calculator entries, open marks, and brief text are deleted immediately, and the audit entry contains none of that content.
5. **Given** erasure already deleted those rows, **When** the daily purge runs, **Then** it deletes nothing further for them and does not recreate them.
6. **Given** the daily purge already deleted those rows, **When** erasure runs for that buyer, **Then** erasure still completes, does not recreate the rows, and its audit entry contains none of the deleted content.
7. **Given** the daily purge or an erasure writes a log or an audit entry, **When** a reviewer reads it, **Then** it has counts and the names of the concerns only, and it has no question body, no answer, no assumption value, and no brief text.
8. **Given** more due rows than one run can delete, **When** that run finishes, **Then** it has deleted the oldest due rows first, and each row it did not reach is deleted on a later daily run of the same purge. No due row is kept once a run has room for it.

---

### Edge Cases

- A template with a missing name, a missing problem statement, or an assumption without a unit and a range cannot be approved.
- Binding a second proof to the same template is refused. This slice has one proof.
- Two saves of the same assumption by the same buyer: the later in-range save replaces the earlier one. The first-stored time does not move. Two buyers never share a row.
- A forwarded link does not identify the opener. The person is known only after they verify, which is the rule the screening already uses.
- A buyer who has not verified sees the same unavailable link treatment the screening already uses for someone who has not verified. This slice adds no landing copy.
- Optional watch analytics stay behind Allow. Essential access, watching and questions keep working after a refusal.
- Existing screenings gain no template until staff approve a synthetic one. Nothing is backfilled. No real template and no real proof asset is seeded.
- Asking, answering, and buyer confirmation of a private question stay as they are. What changes is how long the question row is kept.
- The question meeting brief is computed from question rows. It is not a stored copy. When the rows are deleted, a later brief is empty.
- A champion brief's text is the stored body of that brief. Deleting the row deletes that text. There is no second stored rendering.
- These records have no file in object storage. The purge still removes an object if a row ever pointed at one. In this slice that count is zero.
- Reads of questions, calculator values, and brief text are not stored in a shared cache. After a delete, the next read does not show the old text.
- One daily run deletes the oldest due rows until that run's batch budget is spent. A due row left over is deleted on a later daily run. It is not skipped in favour of a newer row.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST refuse to show a problem room until one synthetic template is approved and one synthetic proof is bound to it.
- **FR-002**: The system MUST bind only a proof whose sharing rights are cleared for a link. An illustrative, unreviewed, revoked, expired, stale, internal-only, or channel-excluded proof MUST be refused.
- **FR-003**: The system MUST show the caveats already recorded on the proof whenever that proof is shown.
- **FR-004**: A verified buyer MUST be able to save an assumption inside the range the approved template states.
- **FR-005**: The system MUST refuse an assumption outside that range and MUST leave the previous stored value unchanged.
- **FR-006**: The system MUST show an assumption the buyer has not saved as unknown, and MUST NOT show a computed result, a return figure, or any number the buyer did not enter.
- **FR-007**: The system MUST keep one buyer's saved assumptions and brief invisible to another viewer of the same link.
- **FR-008**: Watching and asking questions MUST keep working when the buyer has not allowed watch analytics, and a calculator save or a brief edit MUST NOT record a watch event.
- **FR-009**: The system MUST keep each buyer question, calculator entry, calculator-open mark, and champion brief for 90 days from the time that row was first stored, and MUST then delete it fully. Replacing a value or editing text MUST NOT move that time.
- **FR-010**: The buyer MUST be able to edit their own brief draft while it is unreleased. Staff on that screening MUST be able to release that buyer's brief. A release MUST NOT send a message and MUST NOT write an external system.
- **FR-011**: The system MUST hide an unreleased brief from every person except the buyer who owns it and the staff of that screening. A released brief is visible to that buyer and those staff, and not to another viewer.
- **FR-012**: The system MUST stop presenting the proof and the brief as evidence when the proof's rights no longer allow it.
- **FR-013**: Staff on the screening MUST be able to read the saved-assumption metric defined in SC-003, including its empty state and its error state.
- **FR-014**: The system MUST NOT change who may ask a private question, who may answer it, or who may confirm it. The system MUST change how long the question row is kept, as FR-009 requires.
- **FR-015**: The system MUST refuse a template or a proof that is not a synthetic test. It MUST NOT add a counsel or legal sign-off step.
- **FR-016**: The system MUST perform the 90-day full delete as one purge with three concerns: buyer questions, calculator records, and champion-brief text. Calculator records include saved entries and open marks. The purge MUST NOT be three ad-hoc deletes and MUST NOT be a new schedule. One run MUST delete the oldest due rows first. A due row that does not fit in that run MUST be deleted on a later daily run of the same purge.
- **FR-017**: Delete fully MUST remove the row. For a question that is the identifier, the link, the viewer, the story, the body, the status, the answer, who answered, and the times. For a calculator entry that is the identifier, the link, the buyer, the assumption, the value, the unit, and the times. For an open mark that is the link, the buyer, and the time. For a brief that is the identifier, the link, the buyer, the status, the body text, who released it, and the times. Nothing of that content remains in the row, in a derived copy of the brief text, in an object-store object, or in a cache.
- **FR-018**: An erasure request for a person MUST delete that person's question rows, calculator entries, open marks, and brief text immediately, without waiting for day 90. Erasure and the daily purge MUST be idempotent: whichever runs second deletes nothing further and recreates nothing.
- **FR-019**: A purge log and an erasure audit entry MUST record counts and the names of the concerns only. They MUST NOT hold a question body, an answer, an assumption value, a unit, or brief text.
- **FR-020**: The privacy notes MUST state that buyer questions, calculator entries, and champion-brief text are kept 90 days and then deleted fully by the scheduled purge. The notes are `docs/gdpr/retention.md` and the privacy notice that points at it. This requirement cites those files. It does not copy them.

### Key Entities *(include if feature involves data)*

- **Problem template**: The named problem, the statement the buyer sees, and the assumptions. Each assumption has a name, a unit and an inclusive range. A template is draft or approved. Only an approved synthetic template can be bound.
- **Proof binding**: The single synthetic proof attached to one approved template. The proof is an existing story. The binding is allowed only while that story's sharing rights are cleared for a link.
- **Assumption entry**: One buyer's saved value for one assumption on one link. Absent means unknown. Not shared with another buyer. First-stored time does not move when the value is replaced.
- **Calculator open**: The fact that a verified buyer opened the calculator on one link, and when. It stores no watch position. It is deleted with the calculator concern of the same purge.
- **Champion brief**: One buyer's draft or released text on one link. The body is the derived brief text. First-stored time does not move when the body is edited.
- **Buyer question**: The existing question row. This slice does not redefine asking or answering. The purge deletes the whole row 90 days after it was first stored.
- **Saved-assumption metric**: The staff reading defined in SC-003. It counts rooms, not people, and it is not a watch-analytics figure. It is computed from rows that still exist. It is not a stored copy of the values.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A verified buyer can save one in-range assumption and see that same value on a later visit, while that row is inside 90 days. A value outside the range is refused and the stored value is unchanged.
- **SC-002**: Every unsaved assumption is shown as unknown. Across the room and the brief, a reviewer can account for every number from a value the buyer saved or from a caveat already recorded on the proof. No other number appears.
- **SC-003**: Saved-assumption metric, for staff on the screening:
  - **Unit**: count of rooms in which at least one assumption was saved, and the rate of those rooms.
  - **Denominator**: rooms in which a verified buyer opened the calculator. The rate is the count divided by this denominator.
  - **Date range**: rolling 30 days and rolling 90 days, each reported on its own. Rows deleted by the purge are not in the count.
  - **Freshness**: a save is timed when it is first stored. The report shows the as-of time. The rollup is daily.
  - **Grain**: the screening link. A forwarded link does not create a person.
  - **Empty**: a window with no opens shows "no rooms in this window" and shows no rate. A window with opens and no saves shows 0 and shows the denominator.
  - **Error**: a count that cannot be computed shows an error and shows no number. It does not show 0.
  - **Separate bucket**: rooms that never opened the calculator are counted apart from the rate, not folded in as zero.
  - This figure is the saved edit. It is not watch analytics. Watch analytics still wait for Allow.
- **SC-004**: Until a synthetic template is approved and a cleared synthetic proof is bound, the buyer sees an unavailable room and sees no problem, no form and no brief.
- **SC-005**: Releasing a brief sends no message and writes no external record. An unreleased brief is invisible to another viewer of the link.
- **SC-006**: A buyer who has refused optional watch analytics can still watch, ask a question, and save an assumption. The save creates no watch record.
- **SC-007**: After the daily purge, a question, a calculator entry, an open mark, and a brief first stored more than 90 days ago are absent, including the brief text, and a row first stored more recently is still present. An erasure before day 90 has already removed that person's rows. The log and the audit entry for either path contain no content.

## Assumptions

- "Cleared for a link" uses the sharing-rights decision the product already records. This spec does not add a second rights decision.
- Calculator entries are buyer-owned. One brief belongs to one buyer. Two buyers are not merged into one brief.
- 90 days means 90 times 24 hours, measured from the row's first-stored time. That is the reading of "keep 90 days, then delete" that does not let a later edit keep the text forever. It is not a second owner sentence.
- The typo in the earlier draft is ignored. It is not a value, a score, a range, or a test string this spec has to preserve.
- Copy-link sharing already exists and is unchanged. Send, mailbox, CRM, and MCP are out of scope. Nothing in this slice contacts a person who is not already on the link.
- Domain lock, consent receipts, and the rights gate stay as they are on main.
- The saved-assumption metric lives with the screening, not on the watch-analytics report.
- Tony authorized implementation on an isolated branch, not merged, in card t892s3372. This document does not itself change product code. Sentinel reviews the plan before any build.
- No new framework and no new dependency. The written reason is in plan.md.
- No new schedule and no new infrastructure. The purge joins the daily job that already runs. plan.md names that job.
