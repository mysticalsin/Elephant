# Feature Specification: Backlog hardening collision gate

**Feature Branch**: `cursor/vision-backlog-hardening`

**Created**: 2026-11-12

**Status**: Draft

**Input**: User description: "One small bounded hardening slice from main df6f62c4. Keep a candidate only when it does not touch a document already changed by open pull requests 6, 7, 8, 9, or 10. The candidates are rights calendar dates, the deploy note, and a local check for overlapping sign-in codes. Spec Kit 1.4.0, draft pull request, never merge."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - See which backlog items were left undone (Priority: P1)

Tony asks for three small hardenings, and for any of them to be left undone when an open change already owns the same document. A reviewer opens this slice and can see one outcome for each item. A person using Vision sees the same rights dates, the same deploy note, and the same sign-in behavior as on the starting revision.

**Why this priority**: A second edit of a document another open change already owns collides with that change. The value of this slice is an accurate stop.

**Independent Test**: Read the collision record and compare the product with the starting revision. The record gives each of the three candidates exactly one outcome. Rights dates, the deploy note, and sign-in codes are unchanged.

**Acceptance Scenarios**:

1. **Given** the three candidates and the five open pull requests, **When** a candidate's document is already changed by one of those requests, **Then** this slice does not change that document and the record names the request and the document.
2. **Given** the overlapping sign-in code check meets the open sign-in change, **When** the record is written, **Then** that item is deferred and is not described as done.
3. **Given** this slice is finished, **When** the product is compared with the starting revision, **Then** a person sees the same rights dates, the same deploy note, and the same sign-in code issuance.

### Edge Cases

- A candidate whose clean fix would need a refactor of a shared module is reported and is not forced in.
- Retention, segment playback, upload claims, consent and event handling, and database migrations stay unchanged even when a candidate looks as if it needs them.
- A document changed by more than one open pull request is still dropped once.
- The rights-date wording a reviewer may be looking at can live on an unmerged change. This slice is compared with the starting revision, where that wording is absent.
- The slice contains no secret, no real customer data, no remote migration, no deploy, and no new spend.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The slice MUST leave product behavior unchanged for every candidate whose document is already part of an open change in pull requests 6, 7, 8, 9, or 10.
- **FR-002**: The record MUST name each candidate, exactly one outcome (done, dropped, or deferred), the open change it meets, and the document that caused the stop.
- **FR-003**: The overlapping sign-in code check MUST be recorded as deferred when it meets the open sign-in change, and MUST NOT be recorded as done.
- **FR-004**: The slice MUST NOT change retention, segment playback, upload claims, consent or event handling, or database migrations.
- **FR-005**: The slice MUST NOT contain a secret, real customer data, a remote migration, a deploy, or new infrastructure spend.
- **FR-006**: A candidate whose clean fix does not fit the current module MUST be reported and MUST NOT be added as a separate layer.

### Key Entities

- **Backlog candidate**: One of the three requested hardenings: rights calendar dates, the deploy note, and overlapping sign-in codes.
- **Open change**: One of pull requests 6, 7, 8, 9, and 10. It owns every document it adds or edits.
- **Collision record**: The written outcome for each candidate. One outcome per candidate.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: A reviewer matches each of the three candidates to exactly one outcome (done, dropped, or deferred) from the record alone.
- **SC-002**: A comparison of the product with the starting revision shows no change in rights dates, the deploy note, or sign-in code issuance.
- **SC-003**: The record lists zero product behavior changes and names the five open pull requests it was checked against.

## Assumptions

- Collision is by document, not by line. A candidate that touches a document an open pull request changes is dropped even when the lines differ.
- The starting revision is main `df6f62c4d2f4022021466712bd62c6822b45ab43`.
- The five open pull requests are the follow-up tests and docs change (6), consent withdrawal (7), the defect sweep (8), the spec kit pilot (9), and the changelog and sign-in change (10).
- The zone for a future rights-date display (the viewer's zone or the room's zone) is not chosen here, because that candidate is dropped before any display change. The starting revision has no stored room zone.
- Spec Kit 1.4.0 is used for constitution, specify, clarify, plan, tasks, and analyze. The implementation command is not run.
- The shared Spec Kit project files stay with the open spec kit pilot. This slice does not amend the constitution.
