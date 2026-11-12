# Specification Analysis Report

Read-only analyze of `specs/003-backlog-hardening` on 2026-11-12, Spec Kit 1.4.0. This file is a copy of that report, saved after the command. The command did not edit `spec.md`, `plan.md`, or `tasks.md`.

| ID  | Category           | Severity | Location(s)                 | Summary                                                                                                                                                          | Recommendation                                                                                                                                                                                                                                                                                  |
| --- | ------------------ | -------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Constitution       | CRITICAL | plan.md:43, tasks.md:7      | Principle V says every functional requirement gets a failing test before the code, and that tests are never optional. This packet lists no failing product test. | Do not add one here. A rights-date test or a sign-in overlap test would edit a file pull requests 7, 8, or 10 already change, or would add a new module, which principle II forbids. Ask Tony whether a stop-and-report slice is exempt. Do not treat the diff as if it were that failing test. |
| D1  | Duplication        | LOW      | tasks.md:36, tasks.md:50-52 | T002 already requires all three outcomes. T003, T004, and T005 repeat them one candidate at a time.                                                              | Keep the split. T002 is the gate. T003–T005 are the per-candidate trace to FR-002 and FR-003.                                                                                                                                                                                                   |
| I1  | Inconsistency      | LOW      | spec.md:39, research.md     | The spec says "document". The research note names repository paths.                                                                                              | Leave both. The spec stays free of paths. The research note is where the paths belong.                                                                                                                                                                                                          |
| U1  | Underspecification | LOW      | tasks.md:26-64              | The task boxes stay unchecked because the implementation command is not run. The record they confirm is already in the plan documents.                           | A reviewer runs quickstart.md. Unchecked boxes are not missing product work.                                                                                                                                                                                                                    |

**Coverage Summary Table:**

| Requirement Key                | Has Task? | Task IDs               | Notes                                                  |
| ------------------------------ | --------- | ---------------------- | ------------------------------------------------------ |
| FR-001 leave-product-unchanged | Yes       | T003, T004, T005, T006 | Diff plus per-candidate stop                           |
| FR-002 name-each-outcome       | Yes       | T002, T003, T004, T005 | Three rows, one outcome each                           |
| FR-003 defer-sign-in-overlap   | Yes       | T005                   | Deferred, not done                                     |
| FR-004 leave-forbidden-paths   | Yes       | T006                   | Retention, playback, upload claim, consent, migrations |
| FR-005 no-secrets-or-deploy    | Yes       | T006                   | The only added paths are this directory                |
| FR-006 no-bolt-on              | Yes       | T002                   | Research records the refused new module                |
| SC-001 one-outcome-each        | Yes       | T003, T004, T005       | Reviewer reading, not a load test                      |
| SC-002 product-matches-start   | Yes       | T006                   | Diff against df6f62c4                                  |
| SC-003 zero-behavior-changes   | Yes       | T002, T006             | Record plus diff                                       |

**Constitution Alignment Issues:**

- C1. Principle V is not met by a failing test. plan.md calls this a pass with a recorded limit. That limit is the conflict. It is not resolved by editing the product.

Principles I, II, III, IV, VI, VII, VIII, and IX match the packet: no new module, no new dependency, no lifecycle edit, Security & data filled with no change, evidence listed in quickstart.md, the collision rule kept as given, constitution text not copied.

**Unmapped Tasks:**

- T001 confirms the spec file exists. Setup, not a requirement.
- T007 and T008 are polish (save this report, report the packet hash). They are outside the six requirements.

**Metrics:**

- Total Requirements: 6 functional requirements (FR-001–FR-006). 3 success criteria are reading and diff checks, not buildable work.
- Total Tasks: 8
- Coverage % (requirements with >=1 task): 100 (6/6)
- Ambiguity Count: 0
- Duplication Count: 1
- Critical Issues Count: 1

## Next Actions

- C1 is critical. Do not run the implementation command to "fix" it with a product test. That test would collide or bolt on.
- LOW findings do not need an edit before a reviewer reads the record.
- No further specify, plan, or tasks pass is required for the collision record itself.

Would you like concrete remediation edits for the top issue? The only edit that would clear C1 inside this branch is a new test module, and that edit should not be applied unless Tony accepts the bolt-on.
