# Specification Analysis Report

**Feature**: `specs/001-buyer-experience`
**Spec**: spec.md
**Plan**: plan.md
**Tasks**: tasks.md
**Constitution**: `.specify/memory/constitution.md` 1.0.0
**Analyzed**: 2026-11-12
**Mode**: read-only. This file is the report the pilot asked to save. The analysis did not change spec.md, plan.md or tasks.md.

## Specification Analysis Report

| ID | Category | Severity | Location(s) | Summary | Recommendation |
|----|----------|----------|-------------|---------|----------------|
| G1 | Coverage | MEDIUM | spec.md Clarifications Q4; tasks.md header; plan.md Summary | Implementation tasks are listed, and Tony has not authorized implementation. The task header and the plan both say not to start. The acceptance criteria stay testable. | Do not start a writer from this branch. Wait for an owner answer with a Jarvis message id. |
| C1 | Constitution | MEDIUM | constitution.md "Buyer questions"; spec.md FR-014; plan.md Constitution Check | Buyer questions are to be kept 90 days, then purged. On main `df6f62c4` the daily retention job does not purge `share_questions`. This slice does not add question rows and does not change that job. It also does not close the gap. | Treat the purge as a separate spec. Do not read this slice as evidence that the rule is already met, and do not fold the purge into these tasks. |
| I1 | Inconsistency | LOW | tasks.md T008, T007 | T008 is a failing repository test that depends on T007, and the tests group places T008 above T007. The dependency line states the real order. | Follow the Depends lines. Write T007 only after T006 is red, then write T008 so it fails, then write T009. |

**Coverage Summary Table:**

| Requirement Key | Has Task? | Task IDs | Notes |
|-----------------|-----------|----------|-------|
| FR-001 | Yes | T004, T005, T010, T011, T012, T013 | Unavailable until template and proof exist |
| FR-002 | Yes | T004, T005, T010, T011 | Cleared proof only |
| FR-003 | Yes | T010, T012, T013 | Recorded caveats shown |
| FR-004 | Yes | T008, T009, T014, T015 | In-range save |
| FR-005 | Yes | T008, T014, T015 | Out-of-range refusal |
| FR-006 | Yes | T014, T016, T017 | Unknown, no invented number |
| FR-007 | Yes | T014, T015, T020, T022 | Hidden from the other buyer |
| FR-008 | Yes | T014, T015 | No watch event; questions unchanged |
| FR-009 | Yes | T014, T015, T020 | No retention rule, store nothing |
| FR-010 | Yes | T002, T003, T020, T021 | Draft, one release, no send |
| FR-011 | Yes | T020, T021, T022, T023 | Who can see the brief |
| FR-012 | Yes | T004, T005, T010, T020 | Rights block hides evidence |
| FR-013 | Yes | T018, T019 | Metric on the screening |
| FR-014 | Yes | T006, T007, T014, T025 | Question store untouched |
| FR-015 | Yes | T016, T017 | "6 6 6" stays unknown |
| FR-016 | Yes | T010, T011 | No non-synthetic content yet |
| SC-001 | Yes | T014, T015 | Save and refuse |
| SC-002 | Yes | T016, T017 | Unknown and no extra number |
| SC-003 | Yes | T018, T019 | Unit, denominator, windows, empty, error |
| SC-004 | Yes | T010, T012, T013 | Unavailable room |
| SC-005 | Yes | T020, T021 | Release sends nothing |
| SC-006 | Yes | T014, T015 | Refusal of analytics still allows a save once a test rule exists |

**Constitution Alignment Issues:**

- No requirement, plan section or task relaxes a portfolio principle or a Vision rule.
- C1 is a pre-existing gap on main. This slice does not claim to close it. That is why it is MEDIUM and not CRITICAL.
- Sentinel review of Security & data is NOT RUN, as plan.md states. That is an open gate, not a missing section.
- Five owner questions are OPEN with no invented answer. That matches principle VIII. It is not an ambiguity inside a requirement: FR-009 and FR-016 name the behaviour that holds until an answer arrives.

**Unmapped Tasks:**

- T001 checks that no dependency is added. It maps to constitution III, not to an FR.
- T024 adds the inventory row in `docs/state-machines.md` during implementation. It maps to constitution IV.
- T025 runs the quickstart. It maps to the stories it exercises, and it is not itself a product change.

**Metrics:**

- Total Requirements: 16 functional requirements, plus 6 success criteria that need buildable proof (22 keys in the table)
- Total Tasks: 25 (T001–T025)
- Coverage % (requirements with at least one task): 100 (16/16 FR, 6/6 SC)
- Ambiguity Count: 0
- Duplication Count: 0
- Critical Issues Count: 0
- High Issues Count: 0

## Next Actions

- Critical issues: none. High issues: none.
- Do not treat that as permission to implement. Q4 is OPEN, and Sentinel has not reviewed Security & data. plan.md and tasks.md already forbid starting.
- Do not run `/speckit-implement`. This pilot does not include that command.
- A separate spec is the place for the 90-day question purge.

Remediation edits were not applied. The three findings are gates and a reading-order note, not wording to patch inside the requirements.
