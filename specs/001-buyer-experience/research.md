# Research: Problem room

Phase 0 for `specs/001-buyer-experience`. Decisions below are either fixed by main `df6f62c4d2f4022021466712bd62c6822b45ab43` or are fail-closed defaults. Owner questions stay open. No answer is invented for them.

## Decision: This slice is the problem template, one cleared proof, the calculator stub and the champion brief

**Rationale**: Private buyer questions are already on main. `packages/core/src/rooms.ts` groups questions and the meeting brief, `packages/core/src/question-state.ts` is the transition, `packages/db/migrations/0005_screening_rooms.sql` creates `share_questions`, and `apps/api/src/routes/public-share.ts` plus `apps/api/src/routes/shares.ts` expose ask, answer and resolve. `e2e/rooms.spec.ts` covers a private question answered by staff and confirmed by the buyer. Retro-specifying that behaviour would describe shipped work. The roadmap's next unbuilt step that does not send mail is the problem room.

**Alternatives considered**: Spec the 90-day question purge. Rejected as this slice. The constitution states the rule, and the backlog item VISION-QUESTION-RETENTION-POLICY was still "needs clarification" on 2026-11-11. A purge changes the shipped question store and belongs in its own spec. Spec Outlook send. Rejected. This pilot sends nothing, and the roadmap lists send after the brief.

## Decision: Reuse the existing rights verdict

**Rationale**: `rightsVerdict` in `packages/core/src/rooms.ts` already blocks revoked, expired, stale, internal-only, channel-excluded and, when the gate is enforce, unreviewed stories. Illustrative stories are labelled and are not client evidence. Binding a proof requires a cleared story that this function does not block. A second rights engine would be a bolt-on.

**Alternatives considered**: A new "curated catalog" object beside `video_rights`. Rejected. The catalog is the approved template plus one binding. The rights record stays the source.

## Decision: One brief per buyer, no merge

**Rationale**: The roadmap says calculator edits are buyer-owned, and questions on main are already private to the asking viewer. Merging two buyers' numbers into one brief would invent a combined case. Each buyer has their own entries and their own brief. Staff release that buyer's brief.

**Alternatives considered**: One link-level brief that staff compose from every viewer. Rejected. It shows one buyer another buyer's numbers, which FR-007 forbids.

## Decision: Store nothing until a retention rule is recorded

**Rationale**: The constitution fixes 90 days for buyer questions only. It does not name calculator entries or brief text. Inventing 90 days for them would put words in the owner's mouth. Inventing another period would do the same. FR-009 refuses the write. The open question stays in spec.md Clarifications.

**Alternatives considered**: Apply the question rule by analogy. Rejected. Principle VIII says owner decisions are verbatim, and this one was not said.

## Decision: The metric lives on the screening, not on the watch-analytics page

**Rationale**: `apps/web/src/routes/admin/analytics.tsx` is the watch-analytics report, which is optional and consent-gated. A count of explicit saves is a different figure. Placing it there would blur Allow. Staff already open the screening at `apps/web/src/routes/screening-detail.tsx`.

**Alternatives considered**: Add the rate to the org analytics page. Rejected for this slice. The grain is the link, and the org page is where watch figures live.

## Decision: No new dependency and no provider call

**Rationale**: Principle III. The UI, the database and the test runner already exist. Release does not call a mailbox. `docs/deploy-cloudflare.md` already says that with the mailer disabled, staff copy the link. This slice does not change that.

**Alternatives considered**: A templating library for the brief. Rejected. The brief quotes four known parts. String assembly in the existing core package is enough.

## Decision: Unknown brief status loads as draft

**Rationale**: A corrupt status must not look released. The question thread loads an unknown status as resolved so it cannot be answered again. The safe closed state for a brief is the opposite: unreleased. The pure function lives beside the question one, in its own file, for the reason in plan.md.

**Alternatives considered**: Load unknown as released. Rejected. It would show a brief nobody released.

## Decision: "6 6 6" is not researched into a meaning

**Rationale**: It does not appear in main or in the planning pages attached to this pilot. Assigning a score, a range or a default would be an invented answer. It stays unknown.

**Alternatives considered**: Treat it as a placeholder number in the calculator. Rejected.

## Decision: Non-synthetic content waits

**Rationale**: The owner has not named the problem or the proof, and has not said whether counsel must review them, or whether implementation is authorized. Tests use synthetic stories, the same boundary `CONTRIBUTING.md` already sets for fictional data. Production rows are not seeded.

**Alternatives considered**: Pick a sample problem from the roadmap journey. Rejected. That journey is labelled illustrative, and the client names in it are not a decision.

## Unresolved on purpose

These are not technical unknowns. Research does not close them.

- Retention period and purge shape for calculator entries and brief text. OPEN (owner).
- Which template and which proof may exist outside a synthetic test. OPEN (owner).
- Counsel review, and which customer domain is in a pilot. OPEN (owner).
- Whether implementation is authorized. OPEN (owner).
- The meaning of "6 6 6". OPEN (owner). It stays unknown.
