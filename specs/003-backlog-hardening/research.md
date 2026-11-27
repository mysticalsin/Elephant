# Research: Backlog hardening collision gate

Phase 0. Every candidate was checked against the diffs of open pull requests 6, 7, 8, 9, and 10 on `mysticalsin/vision`, from main `df6f62c4d2f4022021466712bd62c6822b45ab43`. Collision is by file. A candidate that shares a file with one of those diffs is not edited.

## Candidate A — rights calendar dates

**Decision**: Dropped. Not implemented.

**Rationale**: The request points at `packages/core/src/rooms.ts` around line 74, where pre-B6 rights dates are shown as a UTC calendar day, so a person in Los Angeles sees the next day. On the starting revision, line 74 is inside `rightsVerdict` and is not a date formatter. Open pull request 8 (`cursor/vision-bugsweep-df6`) adds `calendarDateText` at `packages/core/src/rooms.ts:74`. That function returns the UTC calendar day (`toISOString` sliced to `YYYY-MM-DD`). The same pull request also changes `packages/core/src/rooms.test.ts`, `packages/core/src/schemas/rooms.ts`, `apps/web/src/components/admin/RightsEditor.tsx`, and `apps/web/src/lib/shares.ts`. Open pull request 7 (`cursor/vision-consent-withdrawal`) also changes `packages/core/src/rooms.ts`. The file is already owned. On the starting revision the admin form formats those dates with the local calendar fields in `toDateInput` (`apps/web/src/lib/shares.ts`), and that file is in pull request 8's diff as well.

**Alternatives considered**: Edit `rooms.ts` on this branch anyway. Rejected: the collision rule is file-level. Add a new date module and leave `rooms.ts` alone. Rejected: that is a bolt-on, and a clean fix belongs next to the formatter pull request 8 is adding. Choose the viewer's zone or a room zone now. Rejected for this slice: the candidate is dropped, and the starting revision stores no room zone (`timeZone` appears only on the email date helper and the analytics clock, which are not this candidate).

## Candidate B — deploy note

**Decision**: Dropped. Not implemented.

**Rationale**: The request is to remove the duplicated sentence "Apply them with npx wrangler d1 migrations apply vision --remote before deploy" and to write `0005` without the `.sql` suffix in `docs/deploy-cloudflare.md`. On the starting revision that sentence is absent, and the migration list stops at `0004_share_link`. The apply command is already in the bash block above the paragraph, and the next paragraph already says to run migrations before deploying code that needs them. Open pull request 6 (`cursor/vision-followup-tests-docs`) edits `docs/deploy-cloudflare.md` and introduces both `0005_screening_rooms.sql` and that duplicated sentence on the same line.

**Alternatives considered**: Add `0005` without the suffix on the starting revision, and do not add the sentence. Rejected: it edits the same document pull request 6 already changes. The wording fix belongs on that pull request.

## Candidate C — overlapping sign-in codes

**Decision**: Deferred. Not implemented.

**Rationale**: The request allows a local D1 test for overlapping sign-in code issuance only when it does not collide with pull request 10's OTP changes, and otherwise says to list it as deferred. Open pull request 10 (`cursor/vision-changelog-statemachines-2`) changes `packages/core/src/otp.ts`, `packages/core/src/otp.test.ts`, `packages/db/src/otp-store.ts`, and `packages/db/test/otp-store.test.ts`. It adds an in-memory overlap test and a local D1 test that the replacement leaves one open code. That is the OTP change the request names. A new test file on this branch would still be the same sign-in concern, against code that pull request has not merged.

**Alternatives considered**: Add the local D1 test on the starting revision in the existing test file. Rejected: that file is in pull request 10's diff. Add it in a brand-new file. Rejected: the request says to defer when the OTP changes collide, not to invent a second home.

## Spec Kit project files

**Decision**: Do not add `.specify/` on this branch.

**Rationale**: Open pull request 9 (`cursor/vision-speckit-pilot`) adds `.specify/`, including `feature.json` pointed at `specs/001-buyer-experience` and the constitution at `.specify/memory/constitution.md` (v1.0.0, ratified 2026-11-12). This slice ran Spec Kit 1.4.0 (`0019fa14d12f45edabc2cc3176c9168a68bd0f97`) for constitution, specify, clarify, plan, tasks, and analyze. The constitution command found the ratified text already matched the request and made no amendment. Committing `.specify/feature.json` would point at a different feature directory than pull request 9.

**Alternatives considered**: Commit a second copy of the Spec Kit scripts. Rejected: those paths collide with the pilot, and two `feature.json` values disagree.

## Forbidden paths

**Decision**: Not edited.

**Rationale**: The request forbids retention, segment access, playback, the upload claim, consent and event paths, and migrations. Those paths are also present in the open diffs (pull requests 7, 8, 9, and 10). This branch does not touch them.

## What was done

No product file. No red/green pair. The record in this directory is the slice.
