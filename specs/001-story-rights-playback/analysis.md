# Analysis: Story rights on segments and posters

**Date**: 2026-11-12

**Artifacts**: `spec.md`, `plan.md`, `tasks.md`, `checklists/requirements.md`

**Command**: analyze (read-only). This file is the report. It does not change the other artifacts.

## Findings

| ID  | Category     | Severity | Location                             | Summary                                                                                                                                                |
| --- | ------------ | -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | Coverage     | —        | spec FR-001–FR-010 / tasks T001–T006 | Each functional requirement has a task. FR-010 is a non-edit, guarded by the existing suite in T007.                                                   |
| A2  | Constitution | Low      | plan.md Constitution Check           | No constitution file exists. Accepted: the user limited this run to specify, clarify, plan, tasks, and analyze.                                        |
| A3  | Scope        | —        | spec Assumptions / plan Residuals    | Stale, internal-only, named-client, channel, unreviewed, manifests, the library poster, and the in-player buffer are named residuals, not silent gaps. |
| A4  | Duplication  | —        | plan Design                          | The segment route calls `rightsVerdict`. It does not copy the expiry or revocation rule and does not add a shared loader.                              |
| A5  | Conflict     | —        | spec FR-004 / plan Segments          | `authorizeManifest` stays. The new check is additional and runs before any object read.                                                                |
| A6  | Test order   | —        | tasks T001, T004                     | Each story's test is committed while it fails, then the fix is a separate commit.                                                                      |

## Verdict

No conflict, no uncovered requirement, and no ambiguity left from the clarification session. Safe to implement T001 onward.
