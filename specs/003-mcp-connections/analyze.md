# Analyze: MCP Connections and Privacy Settings

**Date**: 2026-11-18
**Spec Kit**: v1.4.0 analyze, read-only
**Inputs**: constitution, spec.md, clarify.md, plan.md, research.md, data-model.md, contracts/, tasks.md, inventory.md, decisions.md
**Constitution**: `.specify/memory/constitution.md` version 1.0.0, same text as `constitution.md`

## Verdict

The set is consistent enough to implement later. No constitution gate fails. Three issues should be read before coding. None of them require a refactor, and none of them are product code.

## Findings

| ID  | Severity | Where                                               | Finding                                                                                                                                                                                                                                                                                                                     |
| --- | -------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Medium   | spec FR-015, decisions Q7, `rooms.test.ts:994-1008` | Tony's sentence says a refusal erases watch history. The spec correctly follows the test instead: future events stop, stored events remain. A coder who follows Tony's sentence and ignores the spec will break that test and violate constitution II. The cookies part must render `refusalErasesStoredEvents: false`.     |
| A2  | Medium   | spec FR-018, decisions Q8, `docs/gdpr/retention.md` | "90 days" already belongs to read notifications, not to questions. The spec refuses a new 90-day question control. Calculator entries and champion briefs are not stored, so they have no task. If Tony picks decision 8 option B, add a task then. Do not add it now.                                                      |
| A3  | Low      | spec US2, data-model allowed uses                   | Allowed uses are stored and FR-022 says nothing calls them. That is intentional. The card must not imply meeting prep is live. Tasks T022 and T027 do not say this in the UI string. The empty and result copy in the spec is the authority.                                                                                |
| A4  | Low      | plan production transport                           | The fetch adapter is allowed in production when an administrator presses Test, and the allowlist starts empty, so a press cannot leave the building until a host is added. Tests still use the fake. This matches constitution IX and the "no live calls in this run" rule. A later run must not add a test that dials out. |
| A5  | Info     | numbering                                           | `specs/` did not exist on `df6f62c4`. `003` was the directory Tony named and it was free. `001` and `002` are unused on this commit.                                                                                                                                                                                        |

No duplicate writers for consent, retention, domains, or audit. No secret in the contracts' response examples except the request field named `token`, which the contract forbids in responses. Example hosts are `wiki.example.com` and `mcp.example.test`.

## Coverage

| Story                          | Requirements                                   | Tasks     |
| ------------------------------ | ---------------------------------------------- | --------- |
| US1 List                       | FR-001, FR-002, FR-003                         | T015–T018 |
| US2 Add                        | FR-004, FR-005, FR-006, FR-012                 | T019–T022 |
| US3 Test and status            | FR-009, FR-010, FR-011, FR-012                 | T023–T027 |
| US4 Sources and client-facing  | FR-007, FR-008                                 | T028–T029 |
| US5 Privacy shell              | FR-013, FR-016                                 | T030–T031 |
| US6 Cookies                    | FR-014, FR-015, SC-007                         | T032–T034 |
| US7 Access and email           | FR-017                                         | T035–T038 |
| US8 Retention, consents, audit | FR-016, FR-018, FR-019, FR-020, FR-021, SC-008 | T039–T044 |

FR-012 is exercised in T019 (create audit) and T023 (test audit). T014 adds the action names those tests will look up.

FR-022 (no workflow calls a connection) has no positive task that starts a workflow, which is the right shape. There is no meeting-prep caller to delete.

## Constitution

All nine principles pass. Detail is in `plan.md` Constitution Check. Complexity Tracking is empty.

## Ambiguity scan

| Category           | Status                                                                    |
| ------------------ | ------------------------------------------------------------------------- |
| Functional scope   | Clear. MVP is stories 1–8. V2 and V3 are listed.                          |
| Roles              | Clear. Admin only.                                                        |
| Data model         | Clear for new tables. Existing tables unchanged.                          |
| UX empty and error | Clear for the connection list and the consent list.                       |
| Security           | Clear. Token write-only, allowlist fail-closed, client-facing unsettable. |
| Consent behaviour  | Clear in the spec, and different from Tony's one-line summary. See A1.    |
| Retention          | Clear in the spec, and different from a 90-day question rule. See A2.     |
| External servers   | Clear. None seeded. Reachability unknown.                                 |
| Metrics            | Clear. Milliseconds, epoch milliseconds, months, "Never", "not returned". |

## Metrics the UI must not invent

- A connection with no test shows last success "Never", not a duration of zero.
- `elapsedMs` is the test call, not a sync age. There is no sync in the MVP. The card's "last request" is `lastRequestAt`.
- Retention months are the saved setting, or the default 24 when the stored value is illegal, and the part says which.
- Consent "no" is a stored false, not the absence of a row. Absence of a row means they have not chosen.

## Recommendation

Stop this run at the spec, which is what was asked. The next run starts at T003, red, and does not reopen the architecture unless Tony chooses decision 7B or 8B. Those two choices are behaviour changes inside `recordConsent` and `retention.ts`. They are still not a new platform, and they are not part of the tasks above.
